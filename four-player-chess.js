(function (root, factory) {
  const game = factory();
  if (typeof module === "object" && module.exports) module.exports = game;
  if (root) root.FourPlayerChess = game;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const BOARD_SIZE = 14;
  const FILES = "abcdefghijklmn";
  const PLAYERS = ["north", "east", "south", "west"];
  const TYPES = ["pawn", "knight", "bishop", "rook", "queen", "king"];
  const DIRECTIONS = {
    north: [1, 0],
    east: [0, -1],
    south: [-1, 0],
    west: [0, 1]
  };
  const BACK_RANK = ["rook", "knight", "bishop", "queen", "king", "bishop", "knight", "rook"];
  const PIECE_VALUES = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 1000 };

  function isPlayable(row, col) {
    return row >= 3 && row <= 10 || col >= 3 && col <= 10;
  }

  function parseSquare(square) {
    if (typeof square !== "string") return null;
    const match = /^([a-n])(1[0-4]|[1-9])$/.exec(square);
    if (!match) return null;
    const position = { row: BOARD_SIZE - Number(match[2]), col: FILES.indexOf(match[1]) };
    return isPlayable(position.row, position.col) ? position : null;
  }

  function toSquare(row, col) {
    if (!isPlayable(row, col)) return null;
    return `${FILES[col]}${BOARD_SIZE - row}`;
  }

  function initialBoard() {
    const board = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
    PLAYERS.forEach((seat) => {
      const [forwardRow, forwardCol] = DIRECTIONS[seat];
      for (let index = 0; index < 8; index += 1) {
        let backRow;
        let backCol;
        let pawnRow;
        let pawnCol;
        if (seat === "north") {
          backRow = 0;
          backCol = index + 3;
          pawnRow = 1;
          pawnCol = index + 3;
        } else if (seat === "south") {
          backRow = 13;
          backCol = index + 3;
          pawnRow = 12;
          pawnCol = index + 3;
        } else if (seat === "east") {
          backRow = index + 3;
          backCol = 13;
          pawnRow = index + 3;
          pawnCol = 12;
        } else {
          backRow = index + 3;
          backCol = 0;
          pawnRow = index + 3;
          pawnCol = 1;
        }
        board[backRow][backCol] = { seat, type: BACK_RANK[index], hasMoved: false };
        board[pawnRow][pawnCol] = { seat, type: "pawn", hasMoved: false };
      }
    });
    return board;
  }

  function createGame(players) {
    if (!players || typeof players !== "object") throw new Error("Four player names are required.");
    const configuredPlayers = {};
    for (const seat of PLAYERS) {
      const player = players[seat];
      const name = typeof player === "string" ? player : player && player.name;
      if (typeof name !== "string" || !name.trim()) throw new Error("All four seats need a player or bot.");
      configuredPlayers[seat] = {
        name: name.trim(),
        bot: Boolean(player && typeof player === "object" && player.bot),
        eliminated: false,
        eliminationReason: null
      };
    }
    return {
      board: initialBoard(),
      players: configuredPlayers,
      turn: "north",
      status: "playing",
      winner: null,
      finishOrder: [],
      eliminated: [],
      enPassant: null,
      lastMove: null
    };
  }

  function cloneGame(state) {
    return {
      ...state,
      board: state.board.map((row) => row.map((piece) => piece ? { ...piece } : null)),
      players: Object.fromEntries(PLAYERS.map((seat) => [seat, { ...state.players[seat] }])),
      finishOrder: [...state.finishOrder],
      eliminated: [...state.eliminated],
      enPassant: state.enPassant ? { ...state.enPassant, target: { ...state.enPassant.target }, victim: { ...state.enPassant.victim } } : null,
      lastMove: state.lastMove ? { ...state.lastMove } : null
    };
  }

  function inside(row, col) {
    return row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
  }

  function locateKing(state, seat) {
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const piece = state.board[row][col];
        if (piece && piece.seat === seat && piece.type === "king") return { row, col };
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
      if (!isPlayable(row, col) || state.board[row][col]) return false;
      row += rowStep;
      col += colStep;
    }
    return true;
  }

  function isEnPassant(state, seat, to) {
    return Boolean(state.enPassant && state.enPassant.capturableBy === seat &&
      state.enPassant.target.row === to.row && state.enPassant.target.col === to.col);
  }

  function canReach(state, from, to, options) {
    const settings = options || {};
    if (!inside(to.row, to.col) || !isPlayable(to.row, to.col)) return false;
    const piece = state.board[from.row][from.col];
    if (!piece) return false;
    const target = state.board[to.row][to.col];
    if (target && target.seat === piece.seat) return false;
    if (target && target.type === "king" && !settings.allowKingTarget) return false;
    const rowDelta = to.row - from.row;
    const colDelta = to.col - from.col;
    const absRow = Math.abs(rowDelta);
    const absCol = Math.abs(colDelta);

    if (piece.type === "pawn") {
      const [forwardRow, forwardCol] = DIRECTIONS[piece.seat];
      const isForward = rowDelta === forwardRow && colDelta === forwardCol;
      const isDiagonal = forwardRow
        ? rowDelta === forwardRow && absCol === 1
        : colDelta === forwardCol && absRow === 1;
      if (settings.captureOnly) return isDiagonal && Boolean(target);
      if (isDiagonal) return Boolean(target || isEnPassant(state, piece.seat, to));
      if (target || colDelta === 0 && rowDelta === 0) return false;
      if (isForward) return true;
      const isDoubleStep = rowDelta === forwardRow * 2 && colDelta === forwardCol * 2 && !piece.hasMoved;
      if (!isDoubleStep) return false;
      const middle = { row: from.row + forwardRow, col: from.col + forwardCol };
      return isPlayable(middle.row, middle.col) && !state.board[middle.row][middle.col];
    }

    if (piece.type === "knight") return absRow * absCol === 2;
    if (piece.type === "king") return Math.max(absRow, absCol) === 1;
    if (piece.type === "bishop" && absRow !== absCol) return false;
    if (piece.type === "rook" && rowDelta !== 0 && colDelta !== 0) return false;
    if (piece.type === "queen" && rowDelta !== 0 && colDelta !== 0 && absRow !== absCol) return false;
    return pathIsClear(state, from, to);
  }

  function isInCheck(state, seat) {
    const king = locateKing(state, seat);
    if (!king) return true;
    for (const attackerSeat of PLAYERS) {
      if (attackerSeat === seat || state.players[attackerSeat].eliminated) continue;
      for (let row = 0; row < BOARD_SIZE; row += 1) {
        for (let col = 0; col < BOARD_SIZE; col += 1) {
          const piece = state.board[row][col];
          if (piece && piece.seat === attackerSeat &&
            canReach(state, { row, col }, king, { captureOnly: true, allowKingTarget: true })) return true;
        }
      }
    }
    return false;
  }

  function getCastleRookMove(seat, from, to) {
    const axisDelta = seat === "north" || seat === "south" ? to.col - from.col : to.row - from.row;
    if (Math.abs(axisDelta) !== 2) return null;
    const direction = Math.sign(axisDelta);
    if (seat === "north" || seat === "south") {
      const backRow = seat === "north" ? 0 : 13;
      if (from.row !== backRow || to.row !== backRow || from.col !== 7) return null;
      return {
        rookFrom: { row: backRow, col: direction > 0 ? 10 : 3 },
        rookTo: { row: backRow, col: to.col - direction }
      };
    }
    const backCol = seat === "west" ? 0 : 13;
    if (from.col !== backCol || to.col !== backCol || from.row !== 7) return null;
    return {
      rookFrom: { row: direction > 0 ? 10 : 3, col: backCol },
      rookTo: { row: to.row - direction, col: backCol }
    };
  }

  function canCastle(state, from, to, seat) {
    const king = state.board[from.row][from.col];
    const rookMove = getCastleRookMove(seat, from, to);
    if (!king || king.type !== "king" || king.hasMoved || !rookMove) return false;
    const rook = state.board[rookMove.rookFrom.row][rookMove.rookFrom.col];
    if (!rook || rook.seat !== seat || rook.type !== "rook" || rook.hasMoved) return false;
    const rowStep = Math.sign(to.row - from.row);
    const colStep = Math.sign(to.col - from.col);
    let row = from.row + rowStep;
    let col = from.col + colStep;
    while (row !== rookMove.rookFrom.row || col !== rookMove.rookFrom.col) {
      if (state.board[row][col]) return false;
      row += rowStep;
      col += colStep;
    }
    if (isInCheck(state, seat)) return false;
    const transit = cloneGame(state);
    transit.board[from.row][from.col] = null;
    transit.board[from.row + rowStep][from.col + colStep] = { ...king, hasMoved: true };
    return !isInCheck(transit, seat);
  }

  function applyMoveToCopy(state, from, to, promotion) {
    const next = cloneGame(state);
    const piece = next.board[from.row][from.col];
    const target = next.board[to.row][to.col];
    const enPassantCapture = piece.type === "pawn" && !target && isEnPassant(next, piece.seat, to);
    if (enPassantCapture) {
      const victim = next.enPassant.victim;
      next.board[victim.row][victim.col] = null;
    }
    next.board[from.row][from.col] = null;
    const castle = piece.type === "king" && getCastleRookMove(piece.seat, from, to);
    if (castle) {
      const rook = next.board[castle.rookFrom.row][castle.rookFrom.col];
      next.board[castle.rookFrom.row][castle.rookFrom.col] = null;
      next.board[castle.rookTo.row][castle.rookTo.col] = { ...rook, hasMoved: true };
    }
    const moved = { ...piece, hasMoved: true };
    const promotes = piece.type === "pawn" && (
      piece.seat === "north" && to.row === 13 ||
      piece.seat === "south" && to.row === 0 ||
      piece.seat === "east" && to.col === 0 ||
      piece.seat === "west" && to.col === 13
    );
    if (promotes) moved.type = ["queen", "rook", "bishop", "knight"].includes(promotion) ? promotion : "queen";
    next.board[to.row][to.col] = moved;
    next.enPassant = null;
    if (piece.type === "pawn" && (
      Math.abs(to.row - from.row) === 2 || Math.abs(to.col - from.col) === 2
    )) {
      const nextSeat = nextActiveSeat(next, piece.seat);
      next.enPassant = {
        target: { row: (to.row + from.row) / 2, col: (to.col + from.col) / 2 },
        victim: { row: to.row, col: to.col },
        capturableBy: nextSeat
      };
    }
    next.lastMove = {
      from: toSquare(from.row, from.col),
      to: toSquare(to.row, to.col),
      seat: piece.seat,
      piece: piece.type,
      capture: Boolean(target || enPassantCapture),
      promotion: promotes ? moved.type : null
    };
    return next;
  }

  function activeSeats(state) {
    return PLAYERS.filter((seat) => !state.players[seat].eliminated);
  }

  function nextActiveSeat(state, afterSeat) {
    let index = PLAYERS.indexOf(afterSeat);
    for (let count = 0; count < PLAYERS.length; count += 1) {
      index = (index + 1) % PLAYERS.length;
      const candidate = PLAYERS[index];
      if (!state.players[candidate].eliminated) return candidate;
    }
    return null;
  }

  function getLegalMoveList(state, seat) {
    if (!PLAYERS.includes(seat) || state.status !== "playing" ||
      state.players[seat].eliminated || !locateKing(state, seat)) return [];
    const moves = [];
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const piece = state.board[row][col];
        if (!piece || piece.seat !== seat) continue;
        const from = { row, col };
        for (let toRow = 0; toRow < BOARD_SIZE; toRow += 1) {
          for (let toCol = 0; toCol < BOARD_SIZE; toCol += 1) {
            const to = { row: toRow, col: toCol };
            const isCastle = piece.type === "king" && getCastleRookMove(seat, from, to);
            if (!canReach(state, from, to) && !(isCastle && canCastle(state, from, to, seat))) continue;
            const candidate = applyMoveToCopy(state, from, to, "queen");
            if (!isInCheck(candidate, seat)) {
              moves.push({ from: toSquare(row, col), to: toSquare(toRow, toCol) });
            }
          }
        }
      }
    }
    return moves;
  }

  function getLegalMoves(state, square) {
    const from = parseSquare(square);
    if (!from) return [];
    const piece = state.board[from.row][from.col];
    if (!piece || piece.seat !== state.turn || state.status !== "playing") return [];
    return getLegalMoveList(state, piece.seat)
      .filter((move) => move.from === square)
      .map((move) => move.to);
  }

  function getAllLegalMoves(state, seat) {
    return getLegalMoveList(state, seat).map((move) => move.to);
  }

  function eliminatePlayer(state, seat, reason) {
    state.players[seat].eliminated = true;
    state.players[seat].eliminationReason = reason;
    state.eliminated.push(seat);
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        if (state.board[row][col] && state.board[row][col].seat === seat) state.board[row][col] = null;
      }
    }
  }

  function resolveTurn(state, afterSeat) {
    let nextSeat = nextActiveSeat(state, afterSeat);
    for (let count = 0; count < PLAYERS.length && nextSeat; count += 1) {
      state.turn = nextSeat;
      if (!getLegalMoveList(state, nextSeat).length) {
        eliminatePlayer(state, nextSeat, isInCheck(state, nextSeat) ? "checkmate" : "stalemate");
        state.enPassant = null;
        const remaining = activeSeats(state);
        if (remaining.length <= 1) {
          state.status = "finished";
          state.winner = remaining[0] || null;
          state.finishOrder = state.winner
            ? [state.winner, ...state.eliminated.slice().reverse()]
            : state.eliminated.slice().reverse();
          return;
        }
        nextSeat = nextActiveSeat(state, nextSeat);
      } else {
        return;
      }
    }
    if (!nextSeat) {
      state.status = "finished";
      state.winner = null;
    }
  }

  function applyMove(state, fromSquare, toSquareName, promotion) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    const from = parseSquare(fromSquare);
    const to = parseSquare(toSquareName);
    if (!from || !to) throw new Error("Choose a valid board square.");
    const piece = state.board[from.row][from.col];
    if (!piece || piece.seat !== state.turn) throw new Error("Move one of your own pieces.");
    const castle = piece.type === "king" && getCastleRookMove(piece.seat, from, to);
    if (!canReach(state, from, to) && !(castle && canCastle(state, from, to, piece.seat))) {
      throw new Error("That move is not legal.");
    }
    const next = applyMoveToCopy(state, from, to, promotion || "queen");
    if (isInCheck(next, piece.seat)) throw new Error("That move leaves your king in check.");
    resolveTurn(next, piece.seat);
    return next;
  }

  function chooseBotMove(state, random) {
    if (!state || state.status !== "playing" || !state.players[state.turn].bot) return null;
    const moves = getLegalMoveList(state, state.turn);
    if (!moves.length) return null;
    const rng = random || Math.random;
    let bestMove = null;
    let bestScore = -Infinity;
    for (const move of moves) {
      const from = parseSquare(move.from);
      const to = parseSquare(move.to);
      const piece = state.board[from.row][from.col];
      const target = state.board[to.row][to.col];
      const next = applyMoveToCopy(state, from, to, "queen");
      let score = (rng() - 0.5) * 0.4;
      if (target) score += PIECE_VALUES[target.type] * 1.4;
      if (next.lastMove.promotion) score += PIECE_VALUES[next.lastMove.promotion];
      if (["queen", "rook"].includes(piece.type) && to.row >= 4 && to.row <= 9 && to.col >= 4 && to.col <= 9) score += 0.2;
      for (const opponent of PLAYERS) {
        if (opponent !== state.turn && !state.players[opponent].eliminated && isInCheck(next, opponent)) score += 0.8;
      }
      if (score > bestScore) {
        bestScore = score;
        bestMove = move;
      }
    }
    return bestMove;
  }

  function pieceAt(state, square) {
    const position = parseSquare(square);
    return position ? state.board[position.row][position.col] : null;
  }

  return Object.freeze({
    BOARD_SIZE,
    FILES,
    PLAYERS,
    TYPES,
    applyMove,
    chooseBotMove,
    createGame,
    getAllLegalMoves,
    getLegalMoveList,
    getLegalMoves,
    isInCheck,
    isPlayable,
    parseSquare,
    pieceAt,
    toSquare
  });
});
