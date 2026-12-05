(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const boardElement = $("#chess-board");
  const chessInvite = new URLSearchParams(location.search).get("chess");
  let peer = null;
  let connection = null;
  let role = null;
  let game = null;
  let selectedSquare = null;
  let legalTargets = [];
  let pendingMove = false;
  let botTimer = null;
  let openingInvite = false;

  const PIECE_GLYPHS = {
    white: { king: "♔", queen: "♕", rook: "♖", bishop: "♗", knight: "♘", pawn: "♙" },
    black: { king: "♚", queen: "♛", rook: "♜", bishop: "♝", knight: "♞", pawn: "♟" }
  };

  function profileName() {
    return window.ChaosClub.profile.username;
  }

  function setLobbyStatus(message, isError) {
    const status = $("#chess-lobby-status");
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  function renderProfileName(element, username) {
    const name = String(username || "");
    element.replaceChildren(document.createTextNode(name));
    element.classList.remove("profile-name");
    if (name.trim().toLowerCase() !== "owner_luky") return;
    const crown = document.createElement("span");
    crown.className = "owner-crown";
    crown.setAttribute("role", "img");
    crown.setAttribute("aria-label", "Chaos Club owner");
    crown.title = "Chaos Club owner";
    crown.textContent = "👑";
    element.classList.add("profile-name");
    element.append(crown);
  }

  function showChessScreen() {
    if (!window.ChaosClub.isSignedIn) return false;
    $("#login-screen").classList.add("hidden");
    $("#games-screen").classList.add("hidden");
    $("#home-screen").classList.add("hidden");
    $("#game-screen").classList.add("hidden");
    $("#chess-screen").classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
    window.scrollTo(0, 0);
    return true;
  }

  function resetRoom() {
    const previousConnection = connection;
    const previousPeer = peer;
    connection = null;
    peer = null;
    role = null;
    game = null;
    selectedSquare = null;
    legalTargets = [];
    pendingMove = false;
    clearTimeout(botTimer);
    botTimer = null;
    if (previousConnection) previousConnection.close();
    if (previousPeer) previousPeer.destroy();
    $("#chess-room-share").classList.add("hidden");
    $("#chess-invite-link").value = "";
    $("#chess-match").classList.add("hidden");
    $("#chess-lobby").classList.remove("hidden");
    boardElement.replaceChildren();
    $("#chess-last-move").textContent = "Make the first move.";
  }

  function leaveToLibrary() {
    resetRoom();
    $("#chess-screen").classList.add("hidden");
    $("#games-screen").classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
    window.scrollTo(0, 0);
  }

  function reportPeerError(activePeer, error) {
    if (peer !== activePeer) return;
    setLobbyStatus(`Connection error: ${error.message || "could not connect"}`, true);
  }

  function inviteUrl(roomId) {
    const url = new URL(location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("chess", roomId);
    return url.toString();
  }

  function showInvite(roomId) {
    $("#chess-invite-link").value = inviteUrl(roomId);
    $("#chess-room-share").classList.remove("hidden");
  }

  function startHostedGame(opponentName) {
    game = ExplodingChess.createGame(profileName(), opponentName || "Friend");
    $("#chess-lobby").classList.add("hidden");
    $("#chess-match").classList.remove("hidden");
    render();
    if (connection && connection.open) connection.send({ type: "state", game });
  }

  function startBotGame() {
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to play against the bot.", true);
      return;
    }
    resetRoom();
    role = "bot";
    game = ExplodingChess.createGame(profileName(), "Atomic Bot");
    $("#chess-lobby").classList.add("hidden");
    $("#chess-match").classList.remove("hidden");
    render();
  }

  function playBotTurn() {
    botTimer = null;
    if (!game || role !== "bot" || game.status !== "playing" || game.turn !== "black") return;
    try {
      const move = ExplodingChess.chooseBotMove(game);
      if (!move) return;
      game = ExplodingChess.applyMove(game, move.from, move.to);
      render();
    } catch (error) {
      $("#chess-status").textContent = `The bot could not move: ${error.message}`;
    }
  }

  function isValidGameState(candidate) {
    return candidate &&
      Array.isArray(candidate.board) && candidate.board.length === 8 &&
      candidate.board.every((row) => Array.isArray(row) && row.length === 8 &&
        row.every((piece) => piece === null || (
          piece && ExplodingChess.COLORS.includes(piece.color) && ExplodingChess.TYPES.includes(piece.type)
        ))) &&
      candidate.players && typeof candidate.players.white === "string" &&
      typeof candidate.players.black === "string" &&
      ExplodingChess.COLORS.includes(candidate.turn) &&
      ["playing", "finished"].includes(candidate.status) &&
      Array.isArray(candidate.explosion);
  }

  function onGuestMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "hello" && role === "host" && !game) {
      const guestName = typeof message.name === "string" ? message.name.trim().slice(0, 18) : "Friend";
      startHostedGame(guestName || "Friend");
      return;
    }
    if (message.type === "move" && role === "host" && game) {
      try {
        const piece = ExplodingChess.pieceAt(game, message.from);
        if (!piece || piece.color !== "black") throw new Error("It is not the guest's turn.");
        game = ExplodingChess.applyMove(game, message.from, message.to, message.promotion);
        render();
        if (connection && connection.open) connection.send({ type: "state", game });
      } catch (error) {
        setLobbyStatus(`Move rejected: ${error.message}`, true);
        if (connection && connection.open) connection.send({ type: "state", game });
      }
      return;
    }
    if (message.type === "state" && role === "guest") {
      if (!isValidGameState(message.game)) {
        setLobbyStatus("The host sent an invalid game state. Leave and rejoin the room.", true);
        return;
      }
      game = message.game;
      pendingMove = false;
      $("#chess-lobby").classList.add("hidden");
      $("#chess-match").classList.remove("hidden");
      render();
    }
  }

  function attachConnection(nextConnection, isHost) {
    connection = nextConnection;
    nextConnection.on("open", () => {
      if (connection !== nextConnection) return;
      setLobbyStatus(isHost ? "Friend connected. Starting the game…" : "Connected. Waiting for the host…");
      if (!isHost) nextConnection.send({ type: "hello", name: profileName() });
    });
    nextConnection.on("data", (message) => {
      if (connection === nextConnection) onGuestMessage(message);
    });
    nextConnection.on("close", () => {
      if (connection !== nextConnection) return;
      connection = null;
      setLobbyStatus("Your friend disconnected. Leave the room to start again.", true);
      if (game) render();
    });
    nextConnection.on("error", (error) => {
      if (connection === nextConnection) setLobbyStatus(`Connection error: ${error.message}`, true);
    });
  }

  function createPeer(onReady) {
    if (typeof Peer === "undefined") {
      setLobbyStatus("PeerJS could not load. Check your internet connection and reload.", true);
      return null;
    }
    const nextPeer = new Peer();
    peer = nextPeer;
    nextPeer.on("error", (error) => reportPeerError(nextPeer, error));
    nextPeer.on("open", onReady);
    return nextPeer;
  }

  function hostGame() {
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to host a game.", true);
      return;
    }
    resetRoom();
    role = "host";
    setLobbyStatus("Opening a room…");
    const nextPeer = createPeer((roomId) => {
      if (peer !== nextPeer || role !== "host") return;
      showInvite(roomId);
      setLobbyStatus("Room ready. Share the invite link and wait for your friend.");
      nextPeer.on("connection", (nextConnection) => {
        if (role !== "host" || connection) {
          nextConnection.close();
          return;
        }
        attachConnection(nextConnection, true);
      });
    });
    if (!nextPeer) role = null;
  }

  function joinGame(roomId) {
    const code = String(roomId || $("#chess-room-code").value).trim();
    if (!code) {
      setLobbyStatus("Enter your friend's room code first.", true);
      return;
    }
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to join a game.", true);
      return;
    }
    resetRoom();
    role = "guest";
    $("#chess-room-code").value = code;
    setLobbyStatus("Connecting to your friend's room…");
    const nextPeer = createPeer(() => {
      if (peer !== nextPeer || role !== "guest") return;
      const nextConnection = nextPeer.connect(code, { reliable: true });
      attachConnection(nextConnection, false);
    });
    if (!nextPeer) role = null;
  }

  function localColor() {
    return role === "host" ? "white" : role === "guest" ? "black" : null;
  }

  function render() {
    if (!game) return;
    const myColor = localColor();
    const turnName = game.players[game.turn];
    if (game.status === "finished") {
      $("#chess-status").textContent = game.winner
        ? `${game.players[game.winner]} wins by ${game.endReason === "explosion" ? "exploding the king" : "checkmate"}.`
        : "Stalemate — the match is a draw.";
    } else if (role === "bot") {
      $("#chess-status").textContent = game.turn === myColor ? "Your move (White)." : "Atomic Bot is thinking…";
    } else if (!connection || !connection.open) {
      $("#chess-status").textContent = "Your friend disconnected. Leave the game to start over.";
    } else {
      $("#chess-status").textContent = game.turn === myColor
        ? `Your move (${game.turn}).`
        : `${turnName}'s move (${game.turn}).`;
    }
    renderProfileName($("#chess-white-name"), game.players.white);
    renderProfileName($("#chess-black-name"), game.players.black);
    if (game.lastMove) {
      $("#chess-last-move").textContent = `${game.lastMove.capture ? "Blast" : "Move"}: ${game.lastMove.from} → ${game.lastMove.to}`;
    }
    const canMove = Boolean(game.status === "playing" && game.turn === myColor && !pendingMove &&
      (role === "bot" || (connection && connection.open)));
    const targetSet = new Set(legalTargets);
    const rowOrder = Array.from({ length: 8 }, (_, index) => myColor === "black" ? 7 - index : index);
    const colOrder = Array.from({ length: 8 }, (_, index) => myColor === "black" ? 7 - index : index);
    boardElement.innerHTML = rowOrder.map((rowIndex) => colOrder.map((colIndex) => {
      const piece = game.board[rowIndex][colIndex];
      const square = ExplodingChess.toSquare(rowIndex, colIndex);
      const classes = ["chess-square", (rowIndex + colIndex) % 2 ? "dark-square" : "light-square"];
      if (piece) classes.push("occupied-square");
      if (selectedSquare === square) classes.push("selected-square");
      if (targetSet.has(square)) classes.push("legal-square");
      if (game.lastMove && (square === game.lastMove.from || square === game.lastMove.to)) classes.push("last-square");
      if (game.explosion.includes(square)) classes.push("blast-square");
      const pieceLabel = piece ? `${piece.color} ${piece.type}` : "empty";
      const glyph = piece ? PIECE_GLYPHS[piece.color][piece.type] : "";
      return `<button type="button" class="${classes.join(" ")}" data-square="${square}" role="gridcell" aria-label="${square}, ${pieceLabel}" aria-disabled="${!canMove}"><span class="${piece ? `${piece.color}-piece` : ""}">${glyph}</span></button>`;
    }).join("")).join("");
  }

  function requestMove(from, to) {
    if (!game || game.status !== "playing" || game.turn !== localColor()) return;
    if (role === "host") {
      try {
        game = ExplodingChess.applyMove(game, from, to);
        selectedSquare = null;
        legalTargets = [];
        render();
        if (connection && connection.open) connection.send({ type: "state", game });
      } catch (error) {
        setLobbyStatus(`Move rejected: ${error.message}`, true);
      }
    } else if (role === "bot") {
      try {
        game = ExplodingChess.applyMove(game, from, to);
        selectedSquare = null;
        legalTargets = [];
        render();
        if (game.status === "playing" && game.turn === "black") {
          botTimer = setTimeout(playBotTurn, 450);
        }
      } catch (error) {
        $("#chess-status").textContent = `Move rejected: ${error.message}`;
      }
    } else if (role === "guest" && connection && connection.open) {
      selectedSquare = null;
      legalTargets = [];
      pendingMove = true;
      connection.send({ type: "move", from, to, promotion: "queen" });
      render();
    }
  }

  function selectSquare(square) {
    if (!game || pendingMove || game.status !== "playing" || game.turn !== localColor() ||
      (role !== "bot" && (!connection || !connection.open))) return;
    const piece = ExplodingChess.pieceAt(game, square);
    if (selectedSquare && legalTargets.includes(square)) {
      requestMove(selectedSquare, square);
      return;
    }
    if (piece && piece.color === localColor()) {
      selectedSquare = square;
      legalTargets = ExplodingChess.getLegalMoves(game, square);
    } else {
      selectedSquare = null;
      legalTargets = [];
    }
    render();
  }

  async function copyInvite() {
    const input = $("#chess-invite-link");
    try {
      await navigator.clipboard.writeText(input.value);
      setLobbyStatus("Invite link copied. Send it to your friend.");
    } catch (error) {
      input.focus();
      input.select();
      setLobbyStatus("Select the invite link and copy it to share.");
    }
  }

  function openInviteRoom() {
    if (!chessInvite || openingInvite || !window.ChaosClub.isSignedIn) return;
    openingInvite = true;
    if (showChessScreen()) joinGame(chessInvite);
  }

  $("#open-chess-game").addEventListener("click", () => {
    if (!showChessScreen()) return;
    resetRoom();
    setLobbyStatus("A room starts when your friend joins.");
  });
  $("#back-from-chess").addEventListener("click", leaveToLibrary);
  $("#play-chess-bot").addEventListener("click", startBotGame);
  $("#host-chess").addEventListener("click", hostGame);
  $("#join-chess").addEventListener("click", () => joinGame());
  $("#chess-room-code").addEventListener("keydown", (event) => {
    if (event.key === "Enter") joinGame();
  });
  $("#copy-chess-invite").addEventListener("click", copyInvite);
  $("#leave-chess").addEventListener("click", () => {
    resetRoom();
    setLobbyStatus("You left the game. Host a new room or join a friend.");
  });
  boardElement.addEventListener("click", (event) => {
    const squareButton = event.target.closest("[data-square]");
    if (squareButton) selectSquare(squareButton.dataset.square);
  });
  window.addEventListener("chaos-club:profile-ready", openInviteRoom);
  window.ChaosChessApp = Object.freeze({ stop: resetRoom });
  openInviteRoom();
})();
