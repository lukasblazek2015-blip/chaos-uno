(function (root, factory) {
  const game = factory();
  if (typeof module === "object" && module.exports) module.exports = game;
  if (root) root.ExplodingChess = game;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const COLORS = ["white", "black"];
  const TYPES = ["pawn", "knight", "bishop", "rook", "queen", "king"];
  const FILES = "abcdefgh";
  const ROWS = [
    ["rook", "knight", "bishop", "queen", "king", "bishop", "knight", "rook"],
    Array(8).fill("pawn"),
    Array(8).fill(null),
    Array(8).fill(null),
    Array(8).fill(null),
    Array(8).fill(null),
    Array(8).fill("pawn"),
    ["rook", "knight", "bishop", "queen", "king", "bishop", "knight", "rook"]
  ];

  function initialBoard() {
    return ROWS.map((row, rank) => row.map((type) => type
      ? { color: rank < 2 ? "black" : "white", type, hasMoved: false }
      : null));
  }

  function createGame(whiteName, blackName) {
    if (!whiteName || !blackName) throw new Error("Both players need a name.");
    return {
      board: initialBoard(),
      players: { white: String(whiteName), black: String(blackName) },
      turn: "white",
      status: "playing",
      winner: null,
      endReason: null,
      enPassant: null,
      lastMove: null,
      explosion: []
    };
  }

  function parseSquare(square) {
    if (typeof square !== "string" || !/^[a-h][1-8]$/.test(square)) return null;
    return { row: 8 - Number(square[1]), col: FILES.indexOf(square[0]) };
  }

  function toSquare(row, col) {
    return `${FILES[col]}${8 - row}`;
  }

  function inside(row, col) {
    return row >= 0 && row < 8 && col >= 0 && col < 8;
  }

  function cloneGame(state) {
    return {
      ...state,
      board: state.board.map((row) => row.map((piece) => piece ? { ...piece } : null)),
      players: { ...state.players },
      enPassant: state.enPassant ? { ...state.enPassant } : null,
      lastMove: state.lastMove ? { ...state.lastMove } : null,
      explosion: [...state.explosion]
    };
  }

  function locateKing(state, color) {
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const piece = state.board[row][col];
        if (piece && piece.color === color && piece.type === "king") return { row, col };
      }
    }
    return null;
  }

  function pathIsClear(state, from, to) {
    const rowStep = Math.sign(to.row - from.row);
    const colStep = Math.sign(to.col - from.col);
    let row = from.row + rowStep;
    let col = from.col + colStep;
    while (row !== to.row || col !== to.col) {
      if (state.board[row][col]) return false;
      row += rowStep;
      col += colStep;
    }
    return true;
  }

  function canReach(state, from, to, captureOnly, allowKingTarget) {
    const piece = state.board[from.row][from.col];
    const target = state.board[to.row][to.col];
    if (!piece || !inside(to.row, to.col) || (target && target.color === piece.color)) return false;
    if (target && target.type === "king" && !allowKingTarget) return false;

    const rowDelta = to.row - from.row;
    const colDelta = to.col - from.col;
    const absRow = Math.abs(rowDelta);
    const absCol = Math.abs(colDelta);
    if (piece.type === "pawn") {
      const direction = piece.color === "white" ? -1 : 1;
      if (absCol === 1 && rowDelta === direction) {
        return Boolean(target || (
          !captureOnly &&
          state.enPassant &&
          state.enPassant.row === to.row &&
          state.enPassant.col === to.col
        ));
      }
      if (captureOnly || colDelta !== 0 || target) return false;
      if (rowDelta === direction) return true;
      const startingRow = piece.color === "white" ? 6 : 1;
      return from.row === startingRow && rowDelta === direction * 2 &&
        !state.board[from.row + direction][from.col];
    }
    if (piece.type === "knight") return (absRow === 2 && absCol === 1) || (absRow === 1 && absCol === 2);
    if (piece.type === "king") return Math.max(absRow, absCol) === 1;
    if (piece.type === "bishop" && absRow !== absCol) return false;
    if (piece.type === "rook" && rowDelta !== 0 && colDelta !== 0) return false;
    if (piece.type === "queen" && rowDelta !== 0 && colDelta !== 0 && absRow !== absCol) return false;
    return pathIsClear(state, from, to);
  }

  function canCastle(state, from, to) {
    const king = state.board[from.row][from.col];
    if (!king || king.type !== "king" || king.hasMoved || from.col !== 4 || to.row !== from.row) return false;
    const side = to.col === 6 ? "king" : to.col === 2 ? "queen" : null;
    if (!side) return false;
    const rookCol = side === "king" ? 7 : 0;
    const rook = state.board[from.row][rookCol];
    if (!rook || rook.color !== king.color || rook.type !== "rook" || rook.hasMoved) return false;
    const emptyCols = side === "king" ? [5, 6] : [1, 2, 3];
    return emptyCols.every((col) => !state.board[from.row][col]);
  }

  function isBlastNeighbor(square, center) {
    return Math.max(Math.abs(square.row - center.row), Math.abs(square.col - center.col)) <= 1;
  }

  function isBlastCheck(state, color) {
    const king = locateKing(state, color);
    if (!king) return true;
    const attackerColor = color === "white" ? "black" : "white";
    const attackerKing = locateKing(state, attackerColor);

    for (let row = Math.max(0, king.row - 1); row <= Math.min(7, king.row + 1); row += 1) {
      for (let col = Math.max(0, king.col - 1); col <= Math.min(7, king.col + 1); col += 1) {
        const target = state.board[row][col];
        if (!target || target.color !== color || target.type === "king") continue;
        const center = { row, col };
        if (attackerKing && isBlastNeighbor(attackerKing, center)) continue;
        for (let attackerRow = 0; attackerRow < 8; attackerRow += 1) {
          for (let attackerCol = 0; attackerCol < 8; attackerCol += 1) {
            const attacker = state.board[attackerRow][attackerCol];
            if (!attacker || attacker.color !== attackerColor || attacker.type === "king") continue;
            if (canReach(state, { row: attackerRow, col: attackerCol }, center, true)) return true;
          }
        }
      }
    }
    return false;
  }

  function isStandardCheck(state, color) {
    const king = locateKing(state, color);
    if (!king) return true;
    const attackerColor = color === "white" ? "black" : "white";

    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const piece = state.board[row][col];
        if (piece && piece.color === attackerColor &&
          canReach(state, { row, col }, king, true, true)) return true;
      }
    }
    return false;
  }

  function isAtomicCheck(state, color) {
    return isStandardCheck(state, color) || isBlastCheck(state, color);
  }

  function applyMoveToCopy(state, from, to, promotion) {
    const next = cloneGame(state);
    const piece = next.board[from.row][from.col];
    const target = next.board[to.row][to.col];
    const enPassantCapture = piece.type === "pawn" && !target &&
      from.col !== to.col && next.enPassant &&
      next.enPassant.row === to.row && next.enPassant.col === to.col;
    const isCapture = Boolean(target || enPassantCapture);
    if (enPassantCapture) next.board[to.row - (piece.color === "white" ? -1 : 1)][to.col] = null;
    next.board[from.row][from.col] = null;

    if (piece.type === "king" && Math.abs(to.col - from.col) === 2) {
      const rookFromCol = to.col > from.col ? 7 : 0;
      const rookToCol = to.col > from.col ? to.col - 1 : to.col + 1;
      const rook = next.board[from.row][rookFromCol];
      next.board[from.row][rookFromCol] = null;
      next.board[from.row][rookToCol] = { ...rook, hasMoved: true };
    }

    const movedPiece = { ...piece, hasMoved: true };
    if (piece.type === "pawn" && (to.row === 0 || to.row === 7)) {
      movedPiece.type = TYPES.includes(promotion) && promotion !== "pawn" && promotion !== "king"
        ? promotion
        : "queen";
    }
    next.board[to.row][to.col] = movedPiece;

    next.enPassant = null;
    if (piece.type === "pawn" && Math.abs(to.row - from.row) === 2) {
      next.enPassant = { row: (to.row + from.row) / 2, col: from.col };
    }

    next.explosion = [];
    if (isCapture) {
      const center = to;
      for (let row = Math.max(0, center.row - 1); row <= Math.min(7, center.row + 1); row += 1) {
        for (let col = Math.max(0, center.col - 1); col <= Math.min(7, center.col + 1); col += 1) {
          next.explosion.push(toSquare(row, col));
          if (row === center.row && col === center.col) {
            next.board[row][col] = null;
          } else if (next.board[row][col] && next.board[row][col].type !== "pawn") {
            next.board[row][col] = null;
          }
        }
      }
    }
    next.lastMove = { from: toSquare(from.row, from.col), to: toSquare(to.row, to.col), capture: isCapture };
    return next;
  }

  function isLegalMove(state, from, to, promotion) {
    const piece = state.board[from.row][from.col];
    if (!piece) return false;
    const isCastle = piece.type === "king" && Math.abs(to.col - from.col) === 2 && to.row === from.row;
    if (isCastle) {
      if (!canCastle(state, from, to) || isAtomicCheck(state, piece.color)) return false;
      const transitCol = from.col + Math.sign(to.col - from.col);
      const transit = cloneGame(state);
      transit.board[from.row][from.col] = null;
      transit.board[from.row][transitCol] = { ...piece, hasMoved: true };
      if (isAtomicCheck(transit, piece.color)) return false;
    } else if (!canReach(state, from, to, false)) {
      return false;
    }

    const next = applyMoveToCopy(state, from, to, promotion);
    return Boolean(locateKing(next, piece.color)) && !isAtomicCheck(next, piece.color);
  }

  function getLegalMoves(state, square) {
    const from = parseSquare(square);
    if (!from) return [];
    const piece = state.board[from.row][from.col];
    if (!piece || piece.color !== state.turn || state.status !== "playing") return [];
    const moves = [];
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const to = { row, col };
        if (isLegalMove(state, from, to, "queen")) moves.push(toSquare(row, col));
      }
    }
    return moves;
  }

  function getAllLegalMoves(state, color) {
    return getLegalMoveList(state, color).map((move) => move.to);
  }

  function getLegalMoveList(state, color) {
    const moves = [];
    if (!COLORS.includes(color) || state.status !== "playing") return moves;
    const turnState = state.turn === color ? state : { ...state, turn: color };
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const piece = state.board[row][col];
        if (piece && piece.color === color) {
          const from = toSquare(row, col);
          getLegalMoves(turnState, from).forEach((to) => moves.push({ from, to }));
        }
      }
    }
    return moves;
  }

  function chooseBotMove(state, random) {
    if (!state || state.status !== "playing") return null;
    const color = state.turn;
    const opponent = color === "white" ? "black" : "white";
    const moves = getLegalMoveList(state, color);
    if (!moves.length) return null;
    const rng = random || Math.random;
    const values = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 1000 };
    let bestMove = null;
    let bestScore = -Infinity;

    moves.forEach((move) => {
      const piece = pieceAt(state, move.from);
      const destination = parseSquare(move.to);
      const source = parseSquare(move.from);
      const isCapture = Boolean(pieceAt(state, move.to) || (
        piece.type === "pawn" && source.col !== destination.col &&
        state.enPassant && state.enPassant.row === destination.row &&
        state.enPassant.col === destination.col
      ));
      const next = applyMoveToCopy(state, source, destination, "queen");
      let score = (rng() - 0.5) * 0.2;

      if (!locateKing(next, opponent)) score += 100000;
      if (!locateKing(next, color)) score -= 100000;

      if (isCapture) {
        for (let row = Math.max(0, destination.row - 1); row <= Math.min(7, destination.row + 1); row += 1) {
          for (let col = Math.max(0, destination.col - 1); col <= Math.min(7, destination.col + 1); col += 1) {
            const victim = state.board[row][col];
            if (!victim) continue;
            const isCenter = row === destination.row && col === destination.col;
            const isMover = row === source.row && col === source.col;
            if (!isCenter && !isMover && victim.type === "pawn") continue;
            score += victim.color === color ? -values[victim.type] : values[victim.type];
          }
        }
      } else {
        if (destination.row >= 2 && destination.row <= 5 && destination.col >= 2 && destination.col <= 5) score += 0.4;
        if ((piece.type === "knight" || piece.type === "bishop") && source.row === (color === "white" ? 7 : 0)) score += 0.3;
        if (piece.type === "pawn" && (destination.row === 0 || destination.row === 7)) score += 8;
      }
      if (isAtomicCheck(next, opponent)) {
        score += 2;
        if (getLegalMoveList({ ...next, turn: opponent }, opponent).length === 0) score += 10000;
      }
      if (score > bestScore) {
        bestScore = score;
        bestMove = move;
      }
    });
    return bestMove;
  }

  function applyMove(state, fromSquare, toSquareName, promotion) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    const from = parseSquare(fromSquare);
    const to = parseSquare(toSquareName);
    if (!from || !to) throw new Error("Choose a valid board square.");
    const piece = state.board[from.row][from.col];
    if (!piece || piece.color !== state.turn) throw new Error("Move one of your own pieces.");
    if (!isLegalMove(state, from, to, promotion || "queen")) throw new Error("That move is not legal.");

    const next = applyMoveToCopy(state, from, to, promotion || "queen");
    const whiteKing = locateKing(next, "white");
    const blackKing = locateKing(next, "black");
    if (!whiteKing || !blackKing) {
      next.status = "finished";
      next.winner = whiteKing ? "white" : blackKing ? "black" : null;
      next.endReason = "explosion";
      return next;
    }

    next.turn = state.turn === "white" ? "black" : "white";
    if (getAllLegalMoves(next, next.turn).length === 0) {
      next.status = "finished";
      if (isAtomicCheck(next, next.turn)) {
        next.winner = state.turn;
        next.endReason = "checkmate";
      } else {
        next.winner = null;
        next.endReason = "stalemate";
      }
    }
    return next;
  }

  function pieceAt(state, square) {
    const position = parseSquare(square);
    return position ? state.board[position.row][position.col] : null;
  }

  return Object.freeze({
    COLORS,
    TYPES,
    applyMove,
    chooseBotMove,
    createGame,
    getAllLegalMoves,
    getLegalMoves,
    isAtomicCheck,
    parseSquare,
    pieceAt,
    toSquare
  });
});
