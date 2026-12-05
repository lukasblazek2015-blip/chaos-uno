(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const loginScreen = $("#login-screen");
  const gamesScreen = $("#games-screen");
  const chessScreen = $("#chess-screen");
  const homeScreen = $("#home-screen");
  const gameScreen = $("#game-screen");
  const nameInput = $("#player-name");
  const roomInput = $("#room-code");
  const homeMessage = $("#home-message");
  const joinParameter = new URLSearchParams(location.search).get("join");
  const SUPABASE_URL = "https://ukwxkkhwnexdzifafhny.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_7hGf3PSzr4EVUh96WkfMOA_TTDqUprI";
  const OWNER_USERNAME = "owner_luky";
  const profileClient = typeof window.supabase !== "undefined"
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;
  let peer = null;
  let connection = null;
  const connections = new Map();
  let game = null;
  let localPlayerId = null;
  let isHost = false;
  let lobbySettings = null;
  let botTimer = null;
  let pendingWildCardId = null;
  let activeProfile = null;
  let activeProfilePassword = "";
  let activeProfilePasswordProtected = false;
  let autoDrawEnabled = readStore("chaos-club-auto-draw", false) === true;
  let autoDrawTimer = null;
  let autoDrawPending = false;
  let pendingPlayRequestRecipients = [];
  let friendsRefreshTimer = null;
  let friendDirectory = [];
  let friendDirectoryUsernames = new Set();
  let friendDirectoryRequestId = 0;
  let savedFriendProfiles = [];
  const selectedFriendInvites = new Set();
  let recordedGames = readStore("chaos-club-recorded", []);

  window.ChaosClub = Object.freeze({
    get profile() {
      if (!activeProfile) return null;
      return Object.freeze({
        username: activeProfile.username,
        displayName: activeProfile.username,
        wins: Number(activeProfile.wins) || 0,
        secondPlaces: Number(activeProfile.second_places) || 0,
        thirdPlaces: Number(activeProfile.third_places) || 0,
        fourthPlaces: Number(activeProfile.fourth_places) || 0
      });
    },
    get isSignedIn() {
      return Boolean(activeProfile);
    },
    createPlayRequest(username, roomCode, gameType) {
      return createPlayRequest(username, roomCode, gameType);
    }
  });

  function readStore(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value === null ? fallback : value;
    } catch (error) {
      return fallback;
    }
  }

  function playerName() {
    return activeProfile?.username || nameInput.value.trim().slice(0, 18) || "Mystery Menace";
  }

  function setProfileMessage(text, isError) {
    const message = $("#profile-message");
    message.textContent = text;
    message.classList.toggle("error", Boolean(isError));
    const status = $("#profile-status");
    status.textContent = activeProfile ? text : "";
    status.classList.toggle("error", Boolean(isError));
    status.classList.toggle("hidden", !activeProfile || !text);
  }

  function isMissingPasswordRpc(error) {
    return error.code === "PGRST202" || error.code === "42883";
  }

  function renderProfilePasswordTools() {
    $("#profile-password-tools").classList.toggle("hidden", !activeProfile);
    $("#remove-profile-password").classList.toggle("hidden", !activeProfilePasswordProtected);
    $("#continue-to-app").classList.toggle("hidden", !activeProfile);
    $("#sign-out").classList.toggle("hidden", !activeProfile);
    $("#manage-profile").innerHTML = activeProfile
      ? `Profile · ${profileNameMarkup(activeProfile.username)}`
      : "Profile";
  }

  async function loadOrCreateProfile() {
    if (!profileClient) {
      setProfileMessage("Profile service could not load. Check your internet connection and reload.", true);
      return;
    }
    const username = nameInput.value.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,18}$/.test(username)) {
      setProfileMessage("Use 3–18 letters, numbers, or underscores for your username.", true);
      nameInput.focus();
      return;
    }

    const button = $("#save-profile");
    const enteredPassword = $("#profile-password").value;
    if (activeProfile && username === activeProfile.username && !enteredPassword) {
      showSignedInHome();
      return;
    }
    if (enteredPassword && enteredPassword.length < 4) {
      setProfileMessage("Passwords must have at least 4 characters.", true);
      return;
    }
    button.disabled = true;
    nameInput.disabled = true;
    setProfileMessage("Loading username…");
    try {
      let createdProfile = false;
      let passwordFeatureAvailable = true;
      const passwordStatus = await profileClient.rpc("player_password_enabled", { p_username: username });
      if (passwordStatus.error) {
        if (!isMissingPasswordRpc(passwordStatus.error)) throw passwordStatus.error;
        passwordFeatureAvailable = false;
        if (enteredPassword) {
          throw new Error("Password support needs the updated Supabase schema. Run supabase/schema.sql first.");
        }
      }

      let result = await profileClient
        .from("player_profiles")
        .select("username,wins")
        .eq("username", username)
        .maybeSingle();
      if (result.error) throw result.error;

      if (!result.data) {
        result = await profileClient
          .from("player_profiles")
          .insert({ username, wins: 0 })
          .select("username,wins")
          .single();

        if (result.error && result.error.code === "23505") {
          result = await profileClient
            .from("player_profiles")
            .select("username,wins")
            .eq("username", username)
            .single();
        } else if (!result.error) {
          createdProfile = true;
        }
        if (result.error) throw result.error;
      }

      let passwordProtected = false;
      if (passwordFeatureAvailable) {
        const currentPasswordStatus = await profileClient.rpc("player_password_enabled", { p_username: username });
        if (currentPasswordStatus.error) throw currentPasswordStatus.error;
        passwordProtected = currentPasswordStatus.data === true;
      }

      if (passwordProtected) {
        if (!enteredPassword) throw new Error("This profile has a password. Enter it above to sign in.");
        const verification = await profileClient.rpc("verify_player_password", {
          p_username: username,
          p_password: enteredPassword
        });
        if (verification.error) throw verification.error;
        if (verification.data !== true) throw new Error("Password is incorrect or temporarily locked. Try again later.");
      } else if (createdProfile && enteredPassword) {
        const passwordResult = await profileClient.rpc("set_player_password", {
          p_username: username,
          p_current_password: null,
          p_new_password: enteredPassword
        });
        if (passwordResult.error) throw passwordResult.error;
        passwordProtected = true;
      }

      activeProfile = result.data;
      activeProfilePassword = passwordProtected ? enteredPassword : "";
      activeProfilePasswordProtected = passwordProtected;
      nameInput.value = activeProfile.username;
      $("#profile-password").value = "";
      localStorage.setItem("chaos-club-profile", JSON.stringify(activeProfile.username));
      updateHighScore();
      renderProfilePasswordTools();
      setProfileMessage(passwordProtected
        ? `Signed in as ${activeProfile.username}. Your profile password protects score updates.`
        : `Connected as ${activeProfile.username}. This username has no password; use the password form below to add one.`);
      refreshHall();
      showSignedInHome();
      await refreshFriends();
      await refreshFriendDirectory();
      await refreshPlayRequests();
      clearInterval(friendsRefreshTimer);
      friendsRefreshTimer = setInterval(() => {
        refreshPlayRequests();
      }, 10000);
    } catch (error) {
      $("#profile-password").value = "";
      setProfileMessage(`Could not load profile: ${error.message}`, true);
    } finally {
      button.disabled = false;
      nameInput.disabled = false;
    }
  }

  async function setProfilePassword() {
    if (!activeProfile || !profileClient) return;
    const newPassword = $("#new-profile-password").value;
    if (newPassword.length < 4) {
      setProfileMessage("Choose a password with at least 4 characters.", true);
      return;
    }

    const button = $("#set-profile-password");
    button.disabled = true;
    try {
      const { error } = await profileClient.rpc("set_player_password", {
        p_username: activeProfile.username,
        p_current_password: activeProfilePassword || null,
        p_new_password: newPassword
      });
      if (error) throw error;
      activeProfilePassword = newPassword;
      activeProfilePasswordProtected = true;
      $("#new-profile-password").value = "";
      renderProfilePasswordTools();
      setProfileMessage(`Password set for ${activeProfile.username}. Keep it safe; there is no recovery email.`);
    } catch (error) {
      $("#new-profile-password").value = "";
      const message = isMissingPasswordRpc(error)
        ? "Password setup is not installed in Supabase, so nothing was saved. Run the latest supabase/schema.sql in Supabase SQL Editor, reload, then set it again."
        : `Could not set password: ${error.message}`;
      setProfileMessage(message, true);
    } finally {
      button.disabled = false;
    }
  }

  async function removeProfilePassword() {
    if (!activeProfile || !activeProfilePasswordProtected || !profileClient) return;
    const button = $("#remove-profile-password");
    button.disabled = true;
    try {
      const { error } = await profileClient.rpc("set_player_password", {
        p_username: activeProfile.username,
        p_current_password: activeProfilePassword,
        p_new_password: null
      });
      if (error) throw error;
      activeProfilePassword = "";
      activeProfilePasswordProtected = false;
      renderProfilePasswordTools();
      setProfileMessage(`Password removed for ${activeProfile.username}. Anyone can access this profile.`);
    } catch (error) {
      setProfileMessage(`Could not remove password: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  }

  function setFriendMessage(text, isError) {
    const message = $("#friend-message");
    message.textContent = text;
    message.classList.toggle("error", Boolean(isError));
  }

  function normalizedUsername(value) {
    return value.trim().toLowerCase();
  }

  function profileNameMarkup(username) {
    const displayName = String(username || "");
    const ownerCrown = normalizedUsername(displayName) === OWNER_USERNAME
      ? '<span class="owner-crown" role="img" aria-label="Chaos Club owner" title="Chaos Club owner">👑</span>'
      : "";
    return `<span class="profile-name">${escapeHtml(displayName)}${ownerCrown}</span>`;
  }

  function profileMarkup(profile, actionMarkup) {
    const wins = Number(profile.wins) || 0;
    return `<article class="friend-card"><div class="friend-details"><strong>${profileNameMarkup(profile.username)}</strong><span>${wins} ${wins === 1 ? "win" : "wins"} · public profile</span></div><div class="friend-actions">${actionMarkup}</div></article>`;
  }

  function renderSavedFriends() {
    const gameType = $("#friend-game-type").value;
    const isChess = gameType === "chess";
    const isFourChess = gameType === "four-chess";
    $("#friend-bot-options").classList.toggle("hidden", isChess);
    $("#friend-game-seat-note").textContent = isChess
      ? "Exploding Chess is a 1v1 game. Select one friend."
      : isFourChess
        ? "Four-player Chess needs exactly 4 seats: you, friends, and bots."
        : "You + invited friends + bots must fit in 4 seats.";
    $("#create-friend-game").textContent = isChess
      ? "Create chess room and invite friend"
      : isFourChess
        ? "Create Four-Player Chess room and invite selected friends"
        : "Create Chaos Cards room and invite selected friends";

    if (!activeProfile) {
      $("#friend-list").innerHTML = '<p class="empty-friends">Load your username profile above to see your friends.</p>';
      $("#invite-selection-summary").textContent = "Load your username profile to invite friends.";
      $("#create-friend-game").disabled = true;
      return;
    }

    if (!savedFriendProfiles.length) {
      $("#friend-list").innerHTML = '<p class="empty-friends">No friends added yet. Browse accounts above to add some.</p>';
    } else {
      $("#friend-list").innerHTML = savedFriendProfiles.map((profile) => {
        const selected = selectedFriendInvites.has(profile.username);
        const inviteButton = `<button class="button ${selected ? "button-primary" : "button-secondary"}" type="button" aria-pressed="${selected}" data-friend-action="toggle-invite" data-username="${escapeHtml(profile.username)}">${selected ? "Selected ✓" : "Select invite"}</button>`;
        return profileMarkup(profile,
          `${inviteButton}
           <button class="button button-quiet" data-friend-action="remove" data-username="${escapeHtml(profile.username)}">Remove</button>`
        );
      }).join("");
    }

    const count = selectedFriendInvites.size;
    const botCount = isChess ? 0 : Number($("#friend-game-bots").value);
    const maxFriends = isChess ? 1 : 3;
    const seatCount = 1 + count + botCount;
    const hasRoom = count > 0 && count <= maxFriends &&
      (isFourChess ? seatCount === 4 : seatCount <= 4);
    const selectedNames = savedFriendProfiles
      .filter((profile) => selectedFriendInvites.has(profile.username))
      .map((profile) => profile.username);
    $("#invite-selection-summary").textContent = !count
      ? "No friends selected. Tap “Select invite” beside a friend above to add them."
      : count > maxFriends
        ? "Exploding Chess is 1v1. Select one friend or remove extra selections."
      : hasRoom
        ? isChess
          ? `Inviting ${selectedNames.join(", ")} to a 1v1 Exploding Chess room.`
          : isFourChess
            ? `Inviting ${selectedNames.join(", ")} with ${botCount} bot${botCount === 1 ? "" : "s"} to fill all four seats.`
            : `Inviting ${selectedNames.join(", ")} with ${botCount} bot${botCount === 1 ? "" : "s"}.`
        : isFourChess
          ? `This game needs exactly 4 seats. Add/remove a friend or choose ${Math.max(0, 3 - count)} bot${Math.max(0, 3 - count) === 1 ? "" : "s"}.`
          : "Too many players selected. Reduce friends or bots to fit 4 seats.";
    $("#create-friend-game").disabled = !hasRoom;
  }

  function renderFriendDirectory() {
    const query = normalizedUsername($("#friend-search").value);
    const matches = friendDirectory.filter((profile) =>
      profile.username.toLowerCase().includes(query)
    );
    $("#friend-search-result").innerHTML = matches.map((profile) => {
      if (activeProfile?.username === profile.username) {
        return profileMarkup(profile, '<span class="friend-self">You</span>');
      }
      if (!activeProfile) {
        return profileMarkup(profile, '<span class="friend-self">Load your username to add</span>');
      }
      const isFriend = friendDirectoryUsernames.has(profile.username);
      const action = isFriend
        ? `<button class="button button-quiet" data-friend-action="remove" data-username="${escapeHtml(profile.username)}">Remove</button>`
        : `<button class="button button-secondary" data-friend-action="add" data-username="${escapeHtml(profile.username)}">Add friend</button>`;
      return profileMarkup(profile, action);
    }).join("") || '<p class="empty-friends">No accounts match that search.</p>';

    setFriendMessage(friendDirectory.length
      ? query
        ? `Showing ${matches.length} of ${friendDirectory.length} accounts.`
        : `Showing all ${friendDirectory.length} registered accounts.`
      : "No registered accounts found.");
  }

  async function refreshFriendDirectory() {
    if (!profileClient) {
      setFriendMessage("Account directory is unavailable because the profile service did not load.", true);
      return;
    }

    const requestId = ++friendDirectoryRequestId;
    $("#search-friend").disabled = true;
    setFriendMessage("Loading all accounts…");
    try {
      const profiles = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await profileClient
          .from("player_profiles")
          .select("username,wins")
          .order("username", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        profiles.push(...(data || []));
        if (!data || data.length < pageSize) break;
      }

      let friendUsernames = [];
      if (activeProfile) {
        const { data, error } = await profileClient
          .from("player_friends")
          .select("friend_username")
          .eq("username", activeProfile.username);
        if (error) throw error;
        friendUsernames = (data || []).map((link) => link.friend_username);
      }

      if (requestId !== friendDirectoryRequestId) return;
      friendDirectory = profiles;
      friendDirectoryUsernames = new Set(friendUsernames);
      renderFriendDirectory();
    } catch (error) {
      if (requestId !== friendDirectoryRequestId) return;
      $("#friend-search-result").innerHTML = `<p class="empty-friends error">${escapeHtml(error.message)}</p>`;
      setFriendMessage(`Could not load accounts: ${error.message}`, true);
    } finally {
      if (requestId === friendDirectoryRequestId) $("#search-friend").disabled = false;
    }
  }

  function searchFriend() {
    renderFriendDirectory();
  }

  async function refreshFriends() {
    if (!activeProfile || !profileClient) return;
    try {
      const { data: links, error } = await profileClient
        .from("player_friends")
        .select("friend_username")
        .eq("username", activeProfile.username)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const usernames = (links || []).map((link) => link.friend_username);
      if (!usernames.length) {
        savedFriendProfiles = [];
        selectedFriendInvites.clear();
        renderSavedFriends();
        return;
      }
      const { data: profiles, error: profileError } = await profileClient
        .from("player_profiles")
        .select("username,wins,created_at")
        .in("username", usernames);
      if (profileError) throw profileError;
      savedFriendProfiles = profiles || [];
      const currentFriends = new Set(savedFriendProfiles.map((profile) => profile.username));
      for (const username of selectedFriendInvites) {
        if (!currentFriends.has(username)) selectedFriendInvites.delete(username);
      }
      renderSavedFriends();
    } catch (error) {
      $("#friend-list").innerHTML = `<p class="empty-friends error">${escapeHtml(error.message)}</p>`;
    }
  }

  async function refreshPlayRequests() {
    if (!activeProfile || !profileClient) return;
    try {
      const [incoming, outgoing] = await Promise.all([
        profileClient.from("play_requests")
          .select("id,from_username,to_username,room_code,invite_url,status,created_at")
          .eq("to_username", activeProfile.username)
          .eq("status", "pending")
          .order("created_at", { ascending: false }),
        profileClient.from("play_requests")
          .select("id,from_username,to_username,invite_url,status,created_at")
          .eq("from_username", activeProfile.username)
          .in("status", ["pending", "accepted", "declined"])
          .order("created_at", { ascending: false })
          .limit(10)
      ]);
      if (incoming.error) throw incoming.error;
      if (outgoing.error) throw outgoing.error;

      const requesters = [...new Set((incoming.data || []).map((request) => request.from_username))];
      const { data: profiles, error: profileError } = requesters.length
        ? await profileClient.from("player_profiles").select("username,wins").in("username", requesters)
        : { data: [], error: null };
      if (profileError) throw profileError;
      const byName = new Map((profiles || []).map((profile) => [profile.username, profile]));
      const inboundMarkup = (incoming.data || []).map((request) => {
        const profile = byName.get(request.from_username) || { username: request.from_username, wins: 0 };
        const gameType = requestGameType(request.invite_url);
        const gameName = gameType === "four-chess" ? "Four-Player Chess" : gameType === "chess" ? "Exploding Chess" : gameType === "cards" ? "Chaos Cards" : "Unknown game";
        const acceptButton = gameType
          ? `<button class="button button-primary" data-request-action="accept" data-game-type="${gameType}" data-request-id="${request.id}" data-room-code="${escapeHtml(request.room_code)}">Accept ${gameName}</button>`
          : '<span class="friend-self">Unsupported invite</span>';
        return profileMarkup(profile,
          `${acceptButton}
           <button class="button button-quiet" data-request-action="decline" data-request-id="${request.id}">Decline</button>`
        );
      }).join("");
      const outgoingMarkup = (outgoing.data || []).map((request) => {
        const gameType = requestGameType(request.invite_url);
        const gameName = gameType === "four-chess" ? "Four-Player Chess" : gameType === "chess" ? "Exploding Chess" : gameType === "cards" ? "Chaos Cards" : "Unknown game";
        return `<article class="friend-card request-status"><div class="friend-details"><strong>To ${profileNameMarkup(request.to_username)}</strong><span>${gameName} request · ${escapeHtml(request.status)}</span></div></article>`;
      }).join("");
      $("#play-requests").innerHTML = inboundMarkup + outgoingMarkup ||
        '<p class="empty-friends">No play requests yet.</p>';
    } catch (error) {
      $("#play-requests").innerHTML = `<p class="empty-friends error">${escapeHtml(error.message)}</p>`;
    }
  }

  async function addFriend(username) {
    if (!activeProfile) return;
    const { error } = await profileClient.from("player_friends").insert({
      username: activeProfile.username,
      friend_username: username
    });
    if (error && error.code !== "23505") throw error;
    await refreshFriends();
    await refreshFriendDirectory();
    setFriendMessage(`${username} added to your friends.`);
  }

  async function removeFriend(username) {
    if (!activeProfile) return;
    const { error } = await profileClient.from("player_friends").delete()
      .eq("username", activeProfile.username)
      .eq("friend_username", username);
    if (error) throw error;
    await refreshFriends();
    await refreshFriendDirectory();
  }

  function requestGameType(inviteUrl) {
    const url = new URL(inviteUrl, location.origin);
    if (url.searchParams.has("fourChess")) return "four-chess";
    if (url.searchParams.has("chess")) return "chess";
    if (url.searchParams.has("join")) return "cards";
    return null;
  }

  async function sendPlayRequest(username, roomCode, gameType = "cards") {
    if (!activeProfile) throw new Error("Load your username profile first.");
    const inviteParameter = {
      cards: "join",
      chess: "chess",
      "four-chess": "fourChess"
    }[gameType];
    if (!inviteParameter) throw new Error("Choose a supported game.");
    const inviteUrl = new URL(location.href);
    inviteUrl.search = "";
    inviteUrl.hash = "";
    inviteUrl.searchParams.set(inviteParameter, roomCode);
    const { error } = await profileClient.from("play_requests").insert({
      from_username: activeProfile.username,
      to_username: username,
      room_code: roomCode,
      invite_url: inviteUrl.toString(),
      status: "pending"
    });
    if (error) throw error;
  }

  async function createPlayRequest(username, roomCode, gameType) {
    await sendPlayRequest(username, roomCode, gameType);
    await refreshPlayRequests();
  }

  function toggleFriendInvite(username) {
    if (!activeProfile) {
      setFriendMessage("Load your username profile before selecting friends to invite.", true);
      return;
    }
    if (selectedFriendInvites.has(username)) {
      selectedFriendInvites.delete(username);
    } else {
      const gameType = $("#friend-game-type").value;
      const isChess = gameType === "chess";
      if (isChess && selectedFriendInvites.size >= 1) {
        setFriendMessage("Exploding Chess is 1v1. Remove the selected friend before choosing another.", true);
        return;
      }
      if (gameType === "four-chess" && selectedFriendInvites.size >= 3) {
        setFriendMessage("Four-Player Chess has room for up to three friends.", true);
        return;
      }
      const botCount = isChess || gameType === "four-chess" ? 0 : Number($("#friend-game-bots").value);
      if (gameType !== "four-chess" && 1 + selectedFriendInvites.size + 1 + botCount > 4) {
        setFriendMessage(`With ${botCount} bot${botCount === 1 ? "" : "s"}, there is no seat left for another friend.`, true);
        return;
      }
      selectedFriendInvites.add(username);
    }
    if ($("#friend-game-type").value === "four-chess") {
      $("#friend-game-bots").value = String(Math.max(0, 3 - selectedFriendInvites.size));
    }
    renderSavedFriends();
    setFriendMessage(selectedFriendInvites.size
      ? $("#friend-game-type").value === "chess"
        ? "Create a 1v1 Exploding Chess room for your selected friend."
        : $("#friend-game-type").value === "four-chess"
          ? "Your friends and bots fill all four seats. Create the room to send their invites."
          : "Choose your bot count, then create one room to invite everyone selected."
      : "Select one or more friends to invite.");
  }

  function createFriendGame() {
    if (!activeProfile) {
      setFriendMessage("Load your username profile before inviting friends.", true);
      return;
    }
    const gameType = $("#friend-game-type").value;
    const invitees = [...selectedFriendInvites];
    if (gameType === "chess") {
      if (invitees.length !== 1) {
        setFriendMessage("Select exactly one friend for an Exploding Chess room.", true);
        return;
      }
      if (!window.ChaosChessApp || typeof window.ChaosChessApp.hostForFriends !== "function") {
        setFriendMessage("Exploding Chess is not ready. Reload the page and try again.", true);
        return;
      }
      setFriendMessage(`Opening an Exploding Chess room for ${invitees[0]}…`);
      try {
        window.ChaosChessApp.hostForFriends(invitees);
      } catch (error) {
        setFriendMessage(`Could not create the chess room: ${error.message}`, true);
        renderSavedFriends();
      }
      return;
    }
    if (gameType === "four-chess") {
      const botCount = Number($("#friend-game-bots").value);
      if (!invitees.length || invitees.length > 3 || 1 + invitees.length + botCount !== 4) {
        setFriendMessage("Four-Player Chess needs exactly four seats. Choose up to three friends and fill the other seats with bots.", true);
        return;
      }
      if (!window.FourChessApp || typeof window.FourChessApp.hostForFriends !== "function") {
        setFriendMessage("Four-Player Chess is not ready. Reload the page and try again.", true);
        return;
      }
      setFriendMessage(`Opening a four-player room for ${invitees.length} friend${invitees.length === 1 ? "" : "s"} and ${botCount} bot${botCount === 1 ? "" : "s"}…`);
      try {
        window.FourChessApp.hostForFriends(invitees, botCount);
      } catch (error) {
        setFriendMessage(`Could not create the Four-Player Chess room: ${error.message}`, true);
        renderSavedFriends();
      }
      return;
    }
    if (peer || game) {
      setFriendMessage("Leave your current room or game before creating a friend room.", true);
      return;
    }

    const botCount = Number($("#friend-game-bots").value);
    if (!invitees.length) {
      setFriendMessage("Select at least one friend to invite.", true);
      return;
    }
    if (1 + invitees.length + botCount > 4) {
      setFriendMessage("You, the selected friends, and bots can use at most 4 seats.", true);
      return;
    }

    $("#human-count").value = String(invitees.length + 1);
    $("#bot-count").value = String(botCount);
    pendingPlayRequestRecipients = invitees;
    $("#create-friend-game").disabled = true;
    setFriendMessage(`Opening one room for you, ${invitees.length} friend${invitees.length === 1 ? "" : "s"}${botCount ? `, and ${botCount} bot${botCount === 1 ? "" : "s"}` : ""}…`);
    try {
      startHosting();
    } catch (error) {
      pendingPlayRequestRecipients = [];
      setFriendMessage(`Could not create the room: ${error.message}`, true);
      renderSavedFriends();
    }
  }

  async function handleFriendAction(event) {
    const button = event.target.closest("[data-friend-action]");
    if (!button) return;
    const username = button.dataset.username;
    button.disabled = true;
    try {
      if (button.dataset.friendAction === "add") await addFriend(username);
      else if (button.dataset.friendAction === "remove") await removeFriend(username);
      else if (button.dataset.friendAction === "toggle-invite") toggleFriendInvite(username);
    } catch (error) {
      setFriendMessage(`Friend action failed: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  }

  async function handlePlayRequestAction(event) {
    const button = event.target.closest("[data-request-action]");
    if (!button || !activeProfile) return;
    button.disabled = true;
    const requestId = Number(button.dataset.requestId);
    try {
      const status = button.dataset.requestAction === "accept" ? "accepted" : "declined";
      const { error } = await profileClient.from("play_requests")
        .update({ status })
        .eq("id", requestId);
      if (error) throw error;
      await refreshPlayRequests();
      if (status === "accepted") {
        if (button.dataset.gameType === "chess") {
          if (!window.ChaosChessApp || typeof window.ChaosChessApp.joinRoom !== "function") {
            throw new Error("Exploding Chess is not ready. Reload the page and try again.");
          }
          window.ChaosChessApp.joinRoom(button.dataset.roomCode);
        } else if (button.dataset.gameType === "four-chess") {
          if (!window.FourChessApp || typeof window.FourChessApp.joinRoom !== "function") {
            throw new Error("Four-Player Chess is not ready. Reload the page and try again.");
          }
          window.FourChessApp.joinRoom(button.dataset.roomCode);
        } else if (button.dataset.gameType === "cards") {
          roomInput.value = button.dataset.roomCode;
          joinRoom();
        } else {
          throw new Error("This play request has an unsupported game invite.");
        }
      } else {
        setFriendMessage("Play request declined.");
      }
    } catch (error) {
      setFriendMessage(`Could not update play request: ${error.message}`, true);
      button.disabled = false;
    }
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function setMessage(text) {
    homeMessage.textContent = text;
  }

  function showLoginScreen() {
    hideChessScreen();
    hideFourChessScreen();
    window.scrollTo(0, 0);
    loginScreen.classList.remove("hidden");
    gamesScreen.classList.add("hidden");
    homeScreen.classList.add("hidden");
    gameScreen.classList.add("hidden");
    $("#manage-profile").classList.add("hidden");
    if (activeProfile) nameInput.value = activeProfile.username;
    $("#profile-password").value = "";
    renderProfilePasswordTools();
    setProfileMessage(activeProfile
      ? `Signed in as ${activeProfile.username}. Continue or switch profiles below.`
      : "Enter your username to continue. New usernames can be created here.");
  }

  function showSignedInHome() {
    if (joinParameter) {
      setMessage("Your friend invited you to a room. Tap Join to connect.");
      showCardLobby();
    } else {
      showGameLibrary();
    }
    window.dispatchEvent(new Event("chaos-club:profile-ready"));
  }

  function showGame() {
    hideChessScreen();
    hideFourChessScreen();
    if (!activeProfile) {
      showLoginScreen();
      return;
    }
    window.scrollTo(0, 0);
    loginScreen.classList.add("hidden");
    gamesScreen.classList.add("hidden");
    homeScreen.classList.add("hidden");
    gameScreen.classList.remove("hidden");
    $("#manage-profile").classList.add("hidden");
  }

  function showCardLobby() {
    hideChessScreen();
    hideFourChessScreen();
    if (!activeProfile) {
      showLoginScreen();
      return;
    }
    window.scrollTo(0, 0);
    loginScreen.classList.add("hidden");
    gameScreen.classList.add("hidden");
    gamesScreen.classList.add("hidden");
    homeScreen.classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
  }

  function showGameLibrary() {
    hideChessScreen();
    hideFourChessScreen();
    if (!activeProfile) {
      showLoginScreen();
      return;
    }
    window.scrollTo(0, 0);
    loginScreen.classList.add("hidden");
    gameScreen.classList.add("hidden");
    homeScreen.classList.add("hidden");
    gamesScreen.classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
  }

  function hideChessScreen() {
    if (chessScreen) chessScreen.classList.add("hidden");
    if (window.ChaosChessApp) window.ChaosChessApp.stop();
  }

  function hideFourChessScreen() {
    const screen = $("#four-chess-screen");
    if (screen) screen.classList.add("hidden");
    if (window.FourChessApp) window.FourChessApp.stop();
  }

  function signOut() {
    clearInterval(friendsRefreshTimer);
    friendsRefreshTimer = null;
    activeProfile = null;
    activeProfilePassword = "";
    activeProfilePasswordProtected = false;
    localStorage.removeItem("chaos-club-profile");
    $("#profile-password").value = "";
    $("#new-profile-password").value = "";
    nameInput.value = "";
    savedFriendProfiles = [];
    friendDirectory = [];
    friendDirectoryUsernames = new Set();
    selectedFriendInvites.clear();
    pendingPlayRequestRecipients = [];
    renderSavedFriends();
    renderFriendDirectory();
    updateHighScore();
    renderProfilePasswordTools();
    setProfileMessage("Signed out. Sign in to enter Chaos Club.");
    showLoginScreen();
  }

  function fail(message) {
    setMessage(message);
    if (pendingPlayRequestRecipients.length) {
      setFriendMessage(`Could not open a play-request room: ${message}`, true);
      pendingPlayRequestRecipients = [];
      renderSavedFriends();
    }
    clearTimeout(botTimer);
    if (peer) peer.destroy();
    peer = null;
    connection = null;
    connections.clear();
    game = null;
    showCardLobby();
  }

  function initPeer() {
    if (typeof Peer === "undefined") throw new Error("PeerJS could not load. Check your internet connection and try again.");
    peer = new Peer();
    peer.on("error", (error) => {
      fail(error.type === "peer-unavailable" ? "Room not found. Check the code and try again." : `Connection error: ${error.message}`);
    });
    return peer;
  }

  function startHosting() {
    const humanCount = Number($("#human-count").value);
    const botCount = Number($("#bot-count").value);
    if (humanCount + botCount < 2 || humanCount + botCount > 4) {
      const message = "Choose 2–4 total seats. Add at least one friend or bot.";
      setMessage(message);
      if (pendingPlayRequestRecipients.length) setFriendMessage(message, true);
      pendingPlayRequestRecipients = [];
      renderSavedFriends();
      return;
    }
    if (humanCount > 1 && typeof Peer === "undefined") {
      const message = "PeerJS could not load. Check your internet connection and try again.";
      setMessage(message);
      if (pendingPlayRequestRecipients.length) setFriendMessage(message, true);
      pendingPlayRequestRecipients = [];
      renderSavedFriends();
      return;
    }

    isHost = true;
    localPlayerId = "host";
    lobbySettings = {
      humanCount,
      botCount,
      difficulty: $("#bot-difficulty").value
    };
    connections.clear();
    setMessage("Creating your room…");
    if (lobbySettings.humanCount === 1) {
      $("#room-strip").classList.add("hidden");
      $("#active-room-code").textContent = "BOT MATCH";
      showGame();
      startHostedGame();
      return;
    }

    $("#room-strip").classList.remove("hidden");
    const hostPeer = initPeer();
    hostPeer.on("open", (id) => {
      $("#active-room-code").textContent = id;
      showGame();
      showLobby("Waiting for friends to join…");
      if (pendingPlayRequestRecipients.length) {
        const recipients = pendingPlayRequestRecipients;
        pendingPlayRequestRecipients = [];
        Promise.allSettled(recipients.map((recipient) => sendPlayRequest(recipient, id)))
          .then(async (results) => {
            const sent = results.filter((result) => result.status === "fulfilled").length;
            const failed = results.length - sent;
            await refreshPlayRequests();
            if (failed) {
              const errors = results
                .filter((result) => result.status === "rejected")
                .map((result) => result.reason.message);
              setFriendMessage(`Room opened; sent ${sent} of ${results.length} invites. Some failed: ${errors.join("; ")}`, true);
            } else {
              setFriendMessage(`Invites sent to ${sent} friends. They can accept from Play requests.`);
            }
            renderSavedFriends();
          });
      }
    });
    hostPeer.on("connection", (conn) => {
      conn.on("data", (message) => {
        if (message.type === "hello" && !conn.playerId) {
          if (game || connections.size >= lobbySettings.humanCount - 1) {
            conn.send({ type: "error", message: "This room is full or the game has already started." });
            conn.close();
            return;
          }
          let seat = 1;
          while (connections.has(`guest-${seat}`)) seat += 1;
          conn.playerId = `guest-${seat}`;
          conn.playerName = String(message.name || "Friend").slice(0, 18);
          connections.set(conn.playerId, conn);
          showLobby("Friends are joining…");
          sendLobby();
          if (connections.size === lobbySettings.humanCount - 1) startHostedGame();
        } else if (message.type === "action" && game && conn.playerId) {
          applyAction(conn.playerId, message.action);
        }
      });
      conn.on("close", () => {
        if (conn.playerId) connections.delete(conn.playerId);
        if (!game) {
          showLobby("A friend left. Waiting for them to rejoin…");
          sendLobby();
        }
        if (game && game.status === "playing") {
          $("#game-status").textContent = `${conn.playerName || "A player"} disconnected. Leave the room to start over.`;
        }
      });
    });
  }

  function showLobby(message) {
    showGame();
    $("#lobby-panel").classList.remove("hidden");
    $("#table").classList.add("hidden");
    $("#game-standings").classList.add("hidden");
    $("#game-standings").replaceChildren();
    $("#game-status").className = "game-status waiting-turn";
    $("#game-status").textContent = message;
    updateLobbyRoster();
  }

  function updateLobbyRoster() {
    if (!lobbySettings) return;
    const humans = [{ name: playerName(), ready: true }];
    Array.from(connections.values())
      .sort((a, b) => a.playerId.localeCompare(b.playerId))
      .forEach((conn) => humans.push({ name: conn.playerName || "Friend", ready: true }));
    const seats = humans.concat(
      Array.from({ length: lobbySettings.botCount }, (_, index) => ({
        name: `Bot ${index + 1} · ${lobbySettings.difficulty}`,
        ready: true
      }))
    );
    const waiting = lobbySettings.humanCount - humans.length;
    for (let index = 0; index < waiting; index += 1) seats.push({ name: "Waiting for friend…", ready: false });
    $("#lobby-count").textContent = `${waiting} more ${waiting === 1 ? "person" : "people"}`;
    $("#lobby-roster").innerHTML = seats.map((seat) =>
      `<span class="lobby-seat ${seat.ready ? "ready" : ""}">${profileNameMarkup(seat.name)}</span>`
    ).join("");
  }

  function sendLobby() {
    connections.forEach((conn) => {
      if (conn.open) conn.send({
        type: "lobby",
        waiting: lobbySettings.humanCount - connections.size - 1,
        humans: [playerName(), ...Array.from(connections.values())
          .sort((a, b) => a.playerId.localeCompare(b.playerId))
          .map((playerConnection) => playerConnection.playerName)],
        botCount: lobbySettings.botCount,
        difficulty: lobbySettings.difficulty
      });
    });
  }

  function startHostedGame() {
    if (game || !lobbySettings || connections.size !== lobbySettings.humanCount - 1) return;
    const players = [{ id: "host", name: playerName() }];
    Array.from(connections.values())
      .sort((a, b) => a.playerId.localeCompare(b.playerId))
      .forEach((conn) => players.push({ id: conn.playerId, name: conn.playerName }));
    for (let index = 0; index < lobbySettings.botCount; index += 1) {
      players.push({
        id: `bot-${index + 1}`,
        name: ["Snack Goblin", "Card Shark", "Professor Nope"][index],
        isBot: true,
        difficulty: lobbySettings.difficulty
      });
    }

    game = ChaosGame.createGame(players);
    $("#lobby-panel").classList.add("hidden");
    $("#table").classList.remove("hidden");
    render();
    sendState();
  }

  function joinRoom() {
    const roomId = roomInput.value.trim();
    if (!roomId) {
      setMessage("Ask your friend for their room code first.");
      return;
    }
    if (typeof Peer === "undefined") {
      setMessage("PeerJS could not load. Check your internet connection and try again.");
      return;
    }
    isHost = false;
    localPlayerId = null;
    setMessage("Joining your friend's room…");
    const guestPeer = initPeer();
    guestPeer.on("open", () => {
      connection = guestPeer.connect(roomId, { reliable: true });
      connection.on("open", () => {
        $("#active-room-code").textContent = roomId;
        showGame();
        showLobby("Connected! Waiting for the host to start…");
        connection.send({ type: "hello", name: playerName() });
      });
      connection.on("data", (message) => {
        if (message.type === "error") {
          fail(message.message);
          return;
        }
        if (message.type === "lobby") {
          const humans = Array.isArray(message.humans) ? message.humans : ["Room host"];
          const botCount = Number.isInteger(message.botCount) ? message.botCount : 0;
          const waiting = Number.isInteger(message.waiting) ? message.waiting : 0;
          const seats = humans.map((name) => ({ name, ready: true }));
          for (let index = 0; index < botCount; index += 1) {
            seats.push({ name: `Bot ${index + 1} · ${message.difficulty || "medium"}`, ready: true });
          }
          for (let index = 0; index < waiting; index += 1) {
            seats.push({ name: "Waiting for friend…", ready: false });
          }
          $("#lobby-count").textContent = `${waiting} more ${waiting === 1 ? "person" : "people"}`;
          $("#lobby-roster").innerHTML = seats.map((seat) =>
            `<span class="lobby-seat ${seat.ready ? "ready" : ""}">${escapeHtml(seat.name)}</span>`
          ).join("");
          $("#game-status").textContent = waiting > 0
            ? `Connected! Waiting for ${waiting} more ${waiting === 1 ? "person" : "people"}…`
            : "Starting the game…";
          return;
        }
        if (message.type === "state") {
          localPlayerId = message.playerId;
          game = message.state;
          $("#lobby-panel").classList.add("hidden");
          $("#table").classList.remove("hidden");
          render();
          recordPlacement(game);
        }
      });
      connection.on("close", () => {
        if (game && game.status === "playing") {
          $("#game-status").textContent = "The host disconnected. Leave the room to start again.";
        } else fail("The host disconnected. Create or join another room.");
      });
    });
  }

  function publicState(forPlayerId) {
    const spectator = game.finishOrder.includes(forPlayerId) || game.status === "finished";
    return {
      id: game.id,
      players: game.players.map((player) => ({
        id: player.id,
        name: player.name,
        isBot: player.isBot,
        difficulty: player.difficulty,
        hand: spectator || player.id === forPlayerId ? player.hand : undefined
      })),
      cardCounts: game.players.map((player) => player.hand.length),
      topCard: game.discardPile[game.discardPile.length - 1],
      discardPile: [game.discardPile[game.discardPile.length - 1]],
      currentColor: game.currentColor,
      currentPlayer: game.players[game.currentPlayer].id,
      status: game.status,
      winnerId: game.winnerId,
      finishOrder: game.finishOrder.slice()
    };
  }

  function sendState() {
    if (!isHost || !game) return;
    connections.forEach((conn, playerId) => {
      if (conn.open) conn.send({ type: "state", playerId, state: publicState(playerId) });
    });
  }

  function runBotTurn() {
    if (!isHost || !game || game.status !== "playing") return;
    const player = game.players[game.currentPlayer];
    if (!player.isBot) return;
    const action = ChaosGame.chooseBotAction(game, player.id, player.difficulty);
    applyAction(player.id, action);
  }

  function applyAction(playerId, action) {
    try {
      if (action.type === "play") ChaosGame.playCard(game, playerId, action.cardId, action.color);
      else if (action.type === "draw") ChaosGame.drawCard(game, playerId);
      else throw new Error("Unknown move.");
      render();
      sendState();
      recordPlacement(game);
    } catch (error) {
      if (playerId === localPlayerId) $("#game-status").textContent = error.message;
    }
  }

  function doAction(action) {
    if (isHost) applyAction(localPlayerId, action);
    else if (connection && connection.open) connection.send({ type: "action", action });
  }

  function cancelAutoDraw() {
    clearTimeout(autoDrawTimer);
    autoDrawTimer = null;
    autoDrawPending = false;
  }

  function scheduleAutoDraw(isMyTurn, hand, state) {
    const hasPlayableCard = hand.some((card) => ChaosGame.isPlayable(card, state));
    if (!autoDrawEnabled || !isMyTurn || state.status !== "playing" || hasPlayableCard) {
      cancelAutoDraw();
      return false;
    }
    if (autoDrawPending) return true;

    autoDrawPending = true;
    autoDrawTimer = setTimeout(() => {
      autoDrawTimer = null;
      if (!game) {
        cancelAutoDraw();
        return;
      }
      const currentPlayerId = isHost ? game.players[game.currentPlayer]?.id : game.currentPlayer;
      const currentHand = game.players.find((player) => player.id === localPlayerId)?.hand || [];
      const stillCannotPlay = !currentHand.some((card) => ChaosGame.isPlayable(card, game));
      if (!autoDrawEnabled || game.status !== "playing" || currentPlayerId !== localPlayerId || !stillCannotPlay) {
        cancelAutoDraw();
        return;
      }

      $("#game-status").textContent = "No playable cards — drawing automatically…";
      doAction({ type: "draw" });
    }, 700);
    return true;
  }

  function cardMarkup(card, playable, disabled) {
    const special = typeof card.face !== "number";
    const label = special ? ChaosGame.CARD_NAMES[card.face] : `Number ${card.face}`;
    const face = special ? ({
      skip: '<span class="stop-word">STOP</span><span class="stop-sign">✋</span>',
      reverse: '<span class="action-symbol">↻</span>',
      draw2: '<span class="action-symbol">+2</span>',
      wild: '<span class="action-symbol">✦</span>',
      wild4: '<span class="action-symbol">+4</span>'
    })[card.face] : `<span class="number-face">${card.face}</span>`;
    return `<button class="playing-card ${card.color} ${special ? `special-card special-${card.face}` : ""} ${playable ? "playable" : ""}" data-card-id="${escapeHtml(card.id)}" ${disabled ? "disabled" : ""} aria-label="${escapeHtml(`${card.color} ${label}`)}">${face}${special ? `<small>${escapeHtml(label)}</small>` : ""}</button>`;
  }

  function ordinalPlace(place) {
    return ["1st", "2nd", "3rd", "4th"][place - 1] || `${place}th`;
  }

  function miniCardMarkup(card) {
    const face = typeof card.face === "number" ? card.face : ({
      skip: "✋",
      reverse: "↻",
      draw2: "+2",
      wild: "✦",
      wild4: "+4"
    })[card.face] || "?";
    return `<span class="spectator-mini-card ${escapeHtml(card.color)}" aria-label="${escapeHtml(`${card.color} ${String(card.face)}`)}">${face}</span>`;
  }

  function animatePlayedCard(flight) {
    if (!flight || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const target = $("#discard-pile .playing-card");
    if (!target) return;
    const destination = target.getBoundingClientRect();
    const clone = flight.card;
    clone.removeAttribute("id");
    clone.removeAttribute("data-card-id");
    clone.removeAttribute("disabled");
    clone.setAttribute("aria-hidden", "true");
    clone.tabIndex = -1;
    clone.style.cssText = `position:fixed;z-index:20;pointer-events:none;margin:0;left:${flight.rect.left}px;top:${flight.rect.top}px;width:${flight.rect.width}px;height:${flight.rect.height}px;transform-origin:top left;`;
    target.style.opacity = "0";
    document.body.appendChild(clone);

    const dx = destination.left - flight.rect.left;
    const dy = destination.top - flight.rect.top;
    const sx = destination.width / flight.rect.width;
    const sy = destination.height / flight.rect.height;
    let timer;
    const handleVisibility = () => {
      if (document.hidden) finish();
    };
    const finish = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      clone.remove();
      target.style.opacity = "";
    };
    document.addEventListener("visibilitychange", handleVisibility);
    timer = setTimeout(finish, 700);

    if (typeof clone.animate === "function") {
      clone.animate(
        [
          { transform: "translate(0, 0) scale(1)", opacity: 1 },
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.9 }
        ],
        { duration: 480, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
      ).finished.then(finish, finish);
    } else {
      clone.style.transition = "transform 480ms cubic-bezier(0.2, 0.8, 0.2, 1)";
      requestAnimationFrame(() => {
        clone.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
      });
      setTimeout(finish, 520);
    }
  }

  function render() {
    if (!game) return;
    showGame();
    const players = game.players;
    const me = players.find((player) => player.id === localPlayerId);
    if (!me) return;
    const opponents = players.filter((player) => player.id !== localPlayerId);
    const currentId = isHost ? players[game.currentPlayer].id : game.currentPlayer;
    const isMyTurn = game.status === "playing" && currentId === localPlayerId;
    const finishOrder = Array.isArray(game.finishOrder) ? game.finishOrder : [];
    const myPlace = finishOrder.indexOf(localPlayerId) + 1;
    const canSeeAllHands = myPlace > 0 || game.status === "finished";
    const myHand = me.hand || [];
    const topCard = game.discardPile ? game.discardPile[game.discardPile.length - 1] : game.topCard;
    const currentColor = game.currentColor;
    const previousDiscard = $("#discard-pile .playing-card");
    let flight = null;
    if (previousDiscard && previousDiscard.dataset.cardId !== topCard.id) {
      const source = Array.from(document.querySelectorAll("[data-card-id]"))
        .find((element) => element.dataset.cardId === topCard.id) ||
        Array.from(document.querySelectorAll(".opponent-seat"))
          .find((seat) => seat.dataset.playerId === currentId)?.querySelector(".mini-back:last-child");
      if (source) flight = { card: source.cloneNode(true), rect: source.getBoundingClientRect() };
    }

    const opponentArea = $("#opponent-area");
    opponentArea.classList.toggle("turn-active", opponents.some((opponent) => opponent.id === currentId) && game.status === "playing");
    $("#player-area").classList.toggle("turn-active", isMyTurn);
    opponentArea.innerHTML = opponents.map((opponent) => {
      const opponentCount = Array.isArray(opponent.hand)
        ? opponent.hand.length
        : isHost ? opponent.hand.length : game.cardCounts[players.indexOf(opponent)];
      const isActive = currentId === opponent.id && game.status === "playing";
      const kind = opponent.isBot ? `BOT · ${opponent.difficulty}` : "PLAYER";
      const place = finishOrder.indexOf(opponent.id) + 1;
      const rankText = place ? `<br>${ordinalPlace(place).toUpperCase()} PLACE` : "";
      const visibleHand = canSeeAllHands && Array.isArray(opponent.hand);
      const cards = visibleHand
        ? opponent.hand.map(miniCardMarkup).join("")
        : Array.from({ length: Math.min(opponentCount, 7) }, () => '<span class="mini-back"></span>').join("");
      return `<div class="opponent-seat ${isActive ? "turn-active" : ""} ${place ? "player-finished" : ""}" data-player-id="${escapeHtml(opponent.id)}"><div class="opponent-meta">${profileNameMarkup(opponent.name)} · ${opponentCount} cards${isActive ? " · THEIR TURN" : ""}<br>${kind}${rankText}</div><div class="opponent-cards ${visibleHand ? "revealed-hand" : ""}">${cards}</div></div>`;
    }).join("");
    const myRankText = myPlace ? ` · ${ordinalPlace(myPlace).toUpperCase()} PLACE` : "";
    $("#player-area").innerHTML = `<div class="player-meta ${isMyTurn ? "active" : ""}">${profileNameMarkup(me.name)} · ${myHand.length} cards${isMyTurn ? " · YOUR TURN" : ""}${myRankText}</div><div class="hand">${myHand.map((card) => cardMarkup(card, isMyTurn && ChaosGame.isPlayable(card, game), !isMyTurn)).join("")}</div>`;
    $("#discard-pile").innerHTML = cardMarkup(topCard, false, true);
    $("#current-color").innerHTML = `<span class="${currentColor}"></span>`;
    $("#draw-card").disabled = !isMyTurn;
    animatePlayedCard(flight);

    $("#game-standings").classList.toggle("hidden", finishOrder.length === 0);
    const standingsPlayers = players.slice().sort((first, second) => {
      const firstPlace = finishOrder.indexOf(first.id);
      const secondPlace = finishOrder.indexOf(second.id);
      if (firstPlace < 0) return secondPlace < 0 ? 0 : 1;
      if (secondPlace < 0) return -1;
      return firstPlace - secondPlace;
    });
    $("#game-standings").innerHTML = `<h2>Places</h2>${standingsPlayers.map((player) => {
      const place = finishOrder.indexOf(player.id) + 1;
      const label = place ? ordinalPlace(place) : "Still playing";
      return `<div class="standing-row ${place === 1 ? "first-place" : ""}"><strong>${place ? ordinalPlace(place).toUpperCase() : "—"}</strong><span>${profileNameMarkup(player.name)}</span><span>${label}</span></div>`;
    }).join("")}`;

    let status;
    if (game.status === "finished") {
      status = "Game over — final places are shown below.";
      $("#game-status").className = "game-status game-over";
    } else if (myPlace) {
      status = `You placed ${ordinalPlace(myPlace)} — spectating. You can see the other players' cards.`;
      $("#game-status").className = "game-status waiting-turn";
    } else if (!game.id) {
      status = "Connecting to your friend…";
      $("#game-status").className = "game-status";
    } else if (isMyTurn) {
      const waitingForAutoDraw = scheduleAutoDraw(isMyTurn, myHand, game);
      status = waitingForAutoDraw && autoDrawPending
        ? "No playable cards — drawing automatically…"
        : "YOUR TURN — Play a matching card or draw one";
      $("#game-status").className = "game-status your-turn";
    } else {
      scheduleAutoDraw(false, myHand, game);
      const activePlayer = players.find((player) => player.id === currentId);
      status = `${activePlayer.isBot ? "BOT'S" : "OPPONENT'S"} TURN — ${activePlayer.name} is choosing a card`;
      $("#game-status").className = "game-status waiting-turn";
    }
    if (game.status === "finished" || myPlace) scheduleAutoDraw(false, myHand, game);
    $("#game-status").textContent = status;
    clearTimeout(botTimer);
    if (isHost && game.status === "playing" && players[game.currentPlayer].isBot) {
      botTimer = setTimeout(runBotTurn, 750);
    }
  }

  function recordPlacement(state) {
    if (!state || !Array.isArray(state.finishOrder) || !state.id) return;
    const place = state.finishOrder.indexOf(localPlayerId) + 1;
    if (!place || place > 4 || recordedGames.includes(state.id)) return;
    recordedGames.push(state.id);
    localStorage.setItem("chaos-club-recorded", JSON.stringify(recordedGames.slice(-100)));
    const score = readStore("chaos-club-score", { wins: 0 });
    const placeNames = ["first", "second", "third", "fourth"];
    score.places = score.places || {};
    score.places[placeNames[place - 1]] = (Number(score.places[placeNames[place - 1]]) || 0) + 1;
    if (place === 1) score.wins = (Number(score.wins) || 0) + 1;
    score.name = playerName();
    localStorage.setItem("chaos-club-score", JSON.stringify(score));
    updateHighScore();
    if (activeProfile) saveProfilePlacement(activeProfile, place);
  }

  async function saveProfilePlacement(profile, place) {
    try {
      const { data, error } = await profileClient.rpc("record_player_placement", {
        p_username: profile.username,
        p_place: place,
        p_password: activeProfilePassword || null
      });
      if (error) throw error;
      if (activeProfile !== profile) return;
      activeProfile = data;
      updateHighScore();
      setProfileMessage(`${ordinalPlace(place)} place saved online for ${activeProfile.username}. Anyone can access this profile.`);
      await refreshHall();
    } catch (error) {
      if (activeProfile === profile) {
        const message = isMissingPasswordRpc(error)
          ? "Online placement saving needs the updated Supabase schema. Run supabase/schema.sql, then reload."
          : `Your ${ordinalPlace(place)}-place result is saved on this device, but online saving failed: ${error.message}`;
        setProfileMessage(message, true);
      }
    }
  }

  async function refreshHall() {
    const board = $("#hall-board");
    try {
      const { data, error } = await profileClient
        .from("player_profiles")
        .select("username,wins,second_places,third_places,fourth_places")
        .order("wins", { ascending: false })
        .order("second_places", { ascending: false })
        .order("third_places", { ascending: false })
        .order("fourth_places", { ascending: false })
        .limit(10);
      if (error) throw error;
      renderHall(data || [], true);
    } catch (error) {
      const needsSchemaUpdate = error.code === "42703" || error.code === "PGRST204";
      if (needsSchemaUpdate) {
        try {
          const { data, error: legacyError } = await profileClient
            .from("player_profiles")
            .select("username,wins")
            .order("wins", { ascending: false })
            .limit(10);
          if (legacyError) throw legacyError;
          renderHall(data || [], false);
          return;
        } catch (fallbackError) {
          board.innerHTML = `<p class="hall-message">Leaderboard could not load: ${escapeHtml(fallbackError.message)}</p>`;
          return;
        }
      }
      board.innerHTML = `<p class="hall-message">Leaderboard could not load: ${escapeHtml(error.message)}</p>`;
    }
  }

  function renderHall(profiles, hasPlacementCounts) {
    const board = $("#hall-board");
    const rankedProfiles = profiles.filter((profile) =>
      Number(profile.wins) > 0 || (hasPlacementCounts &&
        ["second_places", "third_places", "fourth_places"]
          .some((column) => Number(profile[column]) > 0))
    );
    const updateNotice = hasPlacementCounts ? "" :
      '<p class="hall-message">Run supabase/schema.sql in Supabase SQL Editor to enable second-, third-, and fourth-place tracking.</p>';
    if (!rankedProfiles.length) {
      board.innerHTML = `${updateNotice}<p class="hall-message">No finishes recorded yet. Play a game to claim your place.</p>`;
      return;
    }
    board.innerHTML = `${updateNotice}<div class="hall-row hall-labels" aria-hidden="true"><span>Player</span><span>1st</span><span>2nd</span><span>3rd</span><span>4th</span></div>${rankedProfiles.map((profile, index) =>
      `<div class="hall-row${index === 0 ? " hall-leader" : ""}"><strong>${profileNameMarkup(profile.username)}</strong><span>${Number(profile.wins) || 0}</span><span>${hasPlacementCounts ? Number(profile.second_places) || 0 : "—"}</span><span>${hasPlacementCounts ? Number(profile.third_places) || 0 : "—"}</span><span>${hasPlacementCounts ? Number(profile.fourth_places) || 0 : "—"}</span></div>`
    ).join("")}`;
  }

  function updateHighScore() {
    if (activeProfile) {
      $("#high-score").innerHTML = `${profileNameMarkup(activeProfile.username)} · ${activeProfile.wins} ${activeProfile.wins === 1 ? "win" : "wins"} · online`;
      return;
    }
    const score = readStore("chaos-club-score", { wins: 0 });
    $("#high-score").innerHTML = score.wins ? `${profileNameMarkup(score.name || "You")} · ${score.wins} ${score.wins === 1 ? "win" : "wins"} · this device` : "No wins yet. Time to make history.";
  }

  function inviteUrl() {
    const code = $("#active-room-code").textContent;
    return `${location.origin}${location.pathname}?join=${encodeURIComponent(code)}`;
  }

  function showRoomQr() {
    if (typeof QRCode === "undefined") {
      $("#game-status").textContent = "QR code could not load. Copy the invite link instead.";
      return;
    }

    const code = $("#active-room-code").textContent;
    const qrContainer = $("#room-qr");
    qrContainer.replaceChildren();
    $("#qr-room-code").textContent = code;
    new QRCode(qrContainer, {
      text: inviteUrl(),
      width: 220,
      height: 220,
      colorDark: "#16152a",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.M
    });
    $("#qr-dialog").classList.remove("hidden");
    $("#close-qr").focus();
  }

  async function copyInvite() {
    const code = $("#active-room-code").textContent;
    const url = inviteUrl();
    try {
      await navigator.clipboard.writeText(url);
      $("#copy-room").textContent = "Copied!";
    } catch (error) {
      try {
        await navigator.clipboard.writeText(code);
        $("#copy-room").textContent = "Code copied!";
      } catch (copyError) {
        $("#game-status").textContent = `Share this room code with your friend: ${code}`;
      }
    }
  }

  function leaveRoom() {
    cancelAutoDraw();
    clearTimeout(botTimer);
    if (peer) peer.destroy();
    peer = null;
    connection = null;
    connections.clear();
    game = null;
    localPlayerId = null;
    isHost = false;
    lobbySettings = null;
    $("#lobby-panel").classList.add("hidden");
    $("#table").classList.add("hidden");
    $("#room-strip").classList.remove("hidden");
    $("#copy-room").textContent = "Copy invite link";
    setMessage("");
    showCardLobby();
  }

  $("#open-card-game").addEventListener("click", showCardLobby);
  $("#back-to-games").addEventListener("click", showGameLibrary);
  $("#create-room").addEventListener("click", startHosting);
  $("#profile-login-form").addEventListener("submit", (event) => {
    event.preventDefault();
    loadOrCreateProfile();
  });
  $("#manage-profile").addEventListener("click", showLoginScreen);
  $("#continue-to-app").addEventListener("click", showSignedInHome);
  $("#sign-out").addEventListener("click", signOut);
  $("#set-profile-password").addEventListener("click", setProfilePassword);
  $("#remove-profile-password").addEventListener("click", removeProfilePassword);
  $("#search-friend").addEventListener("click", refreshFriendDirectory);
  $("#friend-search").addEventListener("input", searchFriend);
  $("#friend-search").addEventListener("keydown", (event) => {
    if (event.key === "Enter") searchFriend();
  });
  $("#friend-search-result").addEventListener("click", handleFriendAction);
  $("#friend-list").addEventListener("click", handleFriendAction);
  $("#create-friend-game").addEventListener("click", createFriendGame);
  $("#friend-game-type").addEventListener("change", () => {
    if ($("#friend-game-type").value === "four-chess") {
      $("#friend-game-bots").value = String(Math.max(0, 3 - selectedFriendInvites.size));
    }
    renderSavedFriends();
  });
  $("#friend-game-bots").addEventListener("change", renderSavedFriends);
  $("#play-requests").addEventListener("click", handlePlayRequestAction);
  $("#auto-draw").checked = autoDrawEnabled;
  $("#auto-draw").addEventListener("change", (event) => {
    autoDrawEnabled = event.target.checked;
    localStorage.setItem("chaos-club-auto-draw", JSON.stringify(autoDrawEnabled));
    if (!autoDrawEnabled) cancelAutoDraw();
    else if (game) render();
  });
  nameInput.addEventListener("input", () => {
    if (activeProfile && nameInput.value.trim().toLowerCase() !== activeProfile.username) {
      activeProfile = null;
      activeProfilePassword = "";
      activeProfilePasswordProtected = false;
      renderProfilePasswordTools();
      friendDirectoryUsernames = new Set();
      selectedFriendInvites.clear();
      savedFriendProfiles = [];
      renderSavedFriends();
      renderFriendDirectory();
      clearInterval(friendsRefreshTimer);
      localStorage.removeItem("chaos-club-profile");
      updateHighScore();
      setProfileMessage("Username changed. Load or create it to sync scores.");
    }
  });
  $("#join-room").addEventListener("click", joinRoom);
  $("#draw-card").addEventListener("click", () => {
    cancelAutoDraw();
    doAction({ type: "draw" });
  });
  $("#leave-room").addEventListener("click", leaveRoom);
  $("#show-qr").addEventListener("click", showRoomQr);
  $("#close-qr").addEventListener("click", () => $("#qr-dialog").classList.add("hidden"));
  $("#qr-dialog").addEventListener("click", (event) => {
    if (event.target.id === "qr-dialog") $("#qr-dialog").classList.add("hidden");
  });
  $("#copy-room").addEventListener("click", copyInvite);
  $("#player-area").addEventListener("click", (event) => {
    const button = event.target.closest("[data-card-id]");
    if (!button || button.disabled) return;
    const card = game.players.find((player) => player.id === localPlayerId).hand.find((item) => item.id === button.dataset.cardId);
    if (!card) return;
    if (card.face === "wild" || card.face === "wild4") {
      pendingWildCardId = card.id;
      $("#color-picker").classList.remove("hidden");
    } else doAction({ type: "play", cardId: card.id });
  });
  $("#color-picker").addEventListener("click", (event) => {
    const choice = event.target.closest("[data-color]");
    if (!choice || !pendingWildCardId) return;
    doAction({ type: "play", cardId: pendingWildCardId, color: choice.dataset.color });
    pendingWildCardId = null;
    $("#color-picker").classList.add("hidden");
  });

  if (joinParameter) {
    roomInput.value = joinParameter;
    setProfileMessage("Sign in to open your friend's room invite.");
  }
  updateHighScore();
  const savedUsername = readStore("chaos-club-profile", "");
  if (savedUsername) {
    nameInput.value = savedUsername;
    loadOrCreateProfile();
  }
})();
