import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const supabase = SUPABASE_URL && SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

const STARTING_COINS = 10000;
const MOVIES = [
  { title: 'Baahubali: The Beginning', language: 'Telugu', year: 2015, genre: 'Epic action', opening: 1000, emoji: '⚔️' },
  { title: 'RRR', language: 'Telugu', year: 2022, genre: 'Action drama', opening: 1500, emoji: '🔥' },
  { title: 'Pushpa: The Rise', language: 'Telugu', year: 2021, genre: 'Action thriller', opening: 1200, emoji: '🌿' },
  { title: 'Jawan', language: 'Hindi', year: 2023, genre: 'Action thriller', opening: 1300, emoji: '🚆' },
  { title: '3 Idiots', language: 'Hindi', year: 2009, genre: 'Comedy drama', opening: 800, emoji: '🎓' },
  { title: 'Jailer', language: 'Tamil', year: 2023, genre: 'Action comedy', opening: 1100, emoji: '🕶️' },
  { title: 'K.G.F: Chapter 2', language: 'Kannada', year: 2022, genre: 'Action', opening: 1400, emoji: '⛏️' },
  { title: 'Drishyam', language: 'Malayalam', year: 2013, genre: 'Mystery thriller', opening: 900, emoji: '🧩' }
];

const makeId = () => Math.random().toString(36).slice(2, 10);
const makeCode = () => Math.random().toString(36).slice(2, 6).toUpperCase();
const money = n => '🪙 ' + Number(n || 0).toLocaleString('en-IN');
const initialGame = host => ({
  hostId: host.id,
  players: [{ id: host.id, name: host.name, coins: STARTING_COINS, movies: [] }],
  movieIndex: 0,
  currentBid: MOVIES[0].opening,
  highestBidderId: null,
  status: 'waiting',
  finished: []
});

export default function App() {
  const [name, setName] = useState('');
  const [roomInput, setRoomInput] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [player, setPlayer] = useState(null);
  const [game, setGame] = useState(null);
  const [notice, setNotice] = useState('');
  const [connection, setConnection] = useState('not-connected');
  const [bidAmount, setBidAmount] = useState(0);
  const channelRef = useRef(null);
  const gameRef = useRef(null);
  const playerRef = useRef(null);
  const roomRef = useRef('');
  const hostRef = useRef(false);

  useEffect(() => { gameRef.current = game; }, [game]);
  useEffect(() => { playerRef.current = player; }, [player]);
  useEffect(() => { roomRef.current = roomCode; }, [roomCode]);

  const isHost = !!player && game?.hostId === player.id;
  const movie = game ? MOVIES[game.movieIndex] : null;
  const myPlayer = game?.players.find(p => p.id === player?.id);
  const highestBidder = game?.players.find(p => p.id === game?.highestBidderId);
  const channelName = roomCode ? `movie-arena-${roomCode}` : '';

  const broadcast = async (event, payload) => {
    if (!channelRef.current) return;
    await channelRef.current.send({ type: 'broadcast', event, payload });
  };

  const publishGame = async next => {
    gameRef.current = next;
    setGame(next);
    await broadcast('game-state', next);
  };

  const connectRoom = async (code, currentPlayer, host) => {
    if (!supabase) {
      setNotice('Add your Supabase URL and anon key to the .env file first. See README.md.');
      return false;
    }
    const channel = supabase.channel(`movie-arena-${code}`, {
      config: { broadcast: { self: true }, presence: { key: currentPlayer.id } }
    });
    channelRef.current = channel;
    hostRef.current = host;

    channel
      .on('broadcast', { event: 'game-state' }, ({ payload }) => {
        if (payload) {
          gameRef.current = payload;
          setGame(payload);
          setBidAmount(payload.currentBid + 100);
        }
      })
      .on('broadcast', { event: 'bid-request' }, async ({ payload }) => {
        if (!hostRef.current || !payload) return;
        const current = gameRef.current;
        if (!current || current.status !== 'live') return;
        const bidder = current.players.find(p => p.id === payload.playerId);
        if (!bidder || bidder.coins < payload.amount || payload.amount <= current.currentBid) return;
        const next = {
          ...current,
          currentBid: payload.amount,
          highestBidderId: payload.playerId
        };
        await publishGame(next);
        setNotice(`${bidder.name} bid ${money(payload.amount)}!`);
      })
      .on('broadcast', { event: 'state-request' }, async () => {
        if (hostRef.current && gameRef.current) await broadcast('game-state', gameRef.current);
      })
      .on('broadcast', { event: 'player-join' }, async ({ payload }) => {
        if (!hostRef.current || !payload) return;
        const current = gameRef.current;
        if (!current || current.players.some(p => p.id === payload.id)) {
          await broadcast('game-state', current);
          return;
        }
        if (current.players.length >= 8) {
          setNotice('This room is full (maximum 8 players).');
          return;
        }
        const next = { ...current, players: [...current.players, { ...payload, coins: STARTING_COINS, movies: [] }] };
        await publishGame(next);
        setNotice(`${payload.name} joined the room.`);
      })
      .on('presence', { event: 'sync' }, () => {
        // Presence is useful for connection visibility; the host keeps the shared game state.
      })
      .subscribe(async status => {
        setConnection(status === 'SUBSCRIBED' ? 'connected' : status.toLowerCase());
        if (status === 'SUBSCRIBED') {
          await channel.track({ id: currentPlayer.id, name: currentPlayer.name, onlineAt: new Date().toISOString() });
          if (!host) {
            await channel.send({ type: 'broadcast', event: 'player-join', payload: { id: currentPlayer.id, name: currentPlayer.name } });
            await channel.send({ type: 'broadcast', event: 'state-request', payload: {} });
          }
        }
      });
    return true;
  };

  const createRoom = async () => {
    if (!name.trim()) return setNotice('Enter your player name first.');
    if (!supabase) return setNotice('Set up Supabase first. Follow the README steps below.');
    const p = { id: makeId(), name: name.trim().slice(0, 18) };
    const code = makeCode();
    const initial = initialGame(p);
    setPlayer(p); setRoomCode(code); setGame(initial); setNotice('Room created. Share the code with your friends.');
    gameRef.current = initial; playerRef.current = p; roomRef.current = code;
    await connectRoom(code, p, true);
    // Broadcast after the channel has time to subscribe; joiners can also request the state.
    setTimeout(() => broadcast('game-state', gameRef.current), 700);
  };

  const joinRoom = async () => {
    if (!name.trim()) return setNotice('Enter your player name first.');
    const code = roomInput.trim().toUpperCase();
    if (code.length !== 4) return setNotice('Enter the 4-character room code.');
    if (!supabase) return setNotice('Set up Supabase first. Follow the README steps below.');
    const p = { id: makeId(), name: name.trim().slice(0, 18) };
    setPlayer(p); setRoomCode(code); setGame(null); setNotice('Joining room…');
    playerRef.current = p; roomRef.current = code;
    await connectRoom(code, p, false);
  };

  const startAuction = async () => {
    if (!isHost || !game || game.players.length < 1) return;
    const next = { ...game, status: 'live', currentBid: MOVIES[game.movieIndex].opening, highestBidderId: null };
    await publishGame(next);
    setNotice('Auction started!');
  };

  const placeBid = async () => {
    if (!game || !player || !movie || game.status !== 'live') return;
    if (bidAmount <= game.currentBid) return setNotice('Your bid must be higher than the current bid.');
    if (bidAmount > (myPlayer?.coins || 0)) return setNotice('You do not have enough coins for that bid.');
    await broadcast('bid-request', { playerId: player.id, amount: bidAmount });
    setNotice('Bid sent — waiting for the room host to confirm it.');
  };

  const finishMovie = async () => {
    if (!isHost || !game || game.status !== 'live') return;
    let players = game.players.map(p => ({ ...p }));
    const winner = players.find(p => p.id === game.highestBidderId);
    const finished = [...game.finished];
    if (winner) {
      winner.coins -= game.currentBid;
      winner.movies = [...winner.movies, MOVIES[game.movieIndex].title];
      finished.push({ title: MOVIES[game.movieIndex].title, winner: winner.name, price: game.currentBid });
    } else {
      finished.push({ title: MOVIES[game.movieIndex].title, winner: 'No winner', price: 0 });
    }
    const nextIndex = game.movieIndex + 1;
    const next = nextIndex >= MOVIES.length
      ? { ...game, players, finished, status: 'finished' }
      : { ...game, players, finished, movieIndex: nextIndex, currentBid: MOVIES[nextIndex].opening, highestBidderId: null, status: 'waiting' };
    await publishGame(next);
    setNotice(winner ? `${winner.name} won ${MOVIES[game.movieIndex].title}!` : 'No bids this round.');
  };

  const leaveRoom = async () => {
    if (channelRef.current) {
      await supabase?.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    setPlayer(null); setGame(null); setRoomCode(''); setConnection('not-connected'); setNotice('');
  };

  useEffect(() => () => { if (channelRef.current && supabase) supabase.removeChannel(channelRef.current); }, []);

  const sortedPlayers = useMemo(() => game ? [...game.players].sort((a,b) => b.coins - a.coins) : [], [game]);
  const configured = !!supabase;

  return <main className="page">
    <header className="topbar">
      <a className="brand" href="#"><span className="brand-mark">🎬</span><span>Movie<span className="brand-accent">Arena</span><small>INDIAN CINEMA • FRIENDS • BIDDING</small></span></a>
      <span className={`connection ${connection === 'connected' ? 'online' : ''}`}><i />{connection === 'connected' ? 'LIVE CONNECTION' : configured ? 'CONNECTING' : 'SETUP REQUIRED'}</span>
    </header>

    {!player || !roomCode ? <section className="hero">
      <div className="hero-copy">
        <span className="eyebrow">THE SHOWDOWN STARTS HERE</span>
        <h1>Build your<br/><em>movie empire.</em></h1>
        <p>Outbid your friends. Collect iconic Indian films. Become the ultimate movie mogul — with free virtual coins.</p>
        <div className="feature-row"><span>🪙 10,000 starting coins</span><span>👥 Up to 8 players</span><span>📱 Mobile friendly</span></div>
      </div>
      <div className="entry-card">
        <div className="card-heading"><span className="mini-icon">✦</span><div><h2>Enter the arena</h2><p>Make a name for your movie legacy.</p></div></div>
        <label>YOUR PLAYER NAME</label>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={18} placeholder="e.g. MovieKing" />
        <button className="primary full" onClick={createRoom}>＋ Create a room</button>
        <div className="or"><span/> OR JOIN FRIENDS <span/></div>
        <label>ROOM CODE</label>
        <div className="join-row"><input value={roomInput} onChange={e => setRoomInput(e.target.value.toUpperCase())} maxLength={4} placeholder="ABCD"/><button className="secondary" onClick={joinRoom}>Join room →</button></div>
        {!configured && <p className="setup-note">To enable real online rooms, add your Supabase credentials. Follow the README included with this project.</p>}
        {notice && <p className="notice">{notice}</p>}
      </div>
      <div className="hero-art"><div className="orb orb-one"/><div className="orb orb-two"/><div className="film-card film-back">🎞️<span>THE NEXT<br/>BIG HIT</span></div><div className="film-card film-front"><span className="poster-emoji">🏆</span><b>THE<br/>BLOCKBUSTER</b><small>YOUR NEXT WIN</small></div><span className="floating-coin">🪙</span></div>
    </section> : <section className="game-layout">
      <div className="game-head">
        <div><span className="eyebrow">PRIVATE AUCTION ROOM</span><h1>Room <em>{roomCode}</em></h1><p>Share this code with friends so they can join.</p></div>
        <div className="head-actions"><button className="secondary" onClick={() => navigator.clipboard?.writeText(roomCode).then(() => setNotice('Room code copied!')).catch(() => setNotice(`Your room code is ${roomCode}`))}>▣ Copy code</button><button className="ghost" onClick={leaveRoom}>Leave</button></div>
      </div>
      <div className="game-columns">
        <section className="auction-panel">
          <div className="panel-top"><span className="live-pill"><i/> {game?.status === 'live' ? 'AUCTION LIVE' : game?.status === 'finished' ? 'GAME FINISHED' : 'WAITING ROOM'}</span><span className="round">MOVIE {Math.min((game?.movieIndex || 0)+1, MOVIES.length)} / {MOVIES.length}</span></div>
          {game ? <div className="movie-stage"><div className="movie-poster"><span>{movie?.emoji || '🏆'}</span><small>{movie?.language} • {movie?.year}</small><b>{movie?.title}</b></div><div className="movie-details"><span className="eyebrow">NOW ON THE BLOCK</span><h2>{movie?.title || 'All movies auctioned!'}</h2><p>{movie?.genre} · {movie?.language} cinema</p><div className="bid-summary"><div><small>CURRENT HIGHEST BID</small><strong>{money(game.currentBid)}</strong><span>{highestBidder ? `Leading: ${highestBidder.name}` : 'No bids yet'}</span></div><div><small>OPENING BID</small><strong>{money(movie?.opening || 0)}</strong><span>Minimum increase: 100</span></div></div>
          {game.status === 'waiting' && isHost && <button className="primary" onClick={startAuction}>Start this auction →</button>}
          {game.status === 'waiting' && !isHost && <p className="waiting-message">Waiting for the room host to start the auction…</p>}
          {game.status === 'live' && <div className="bid-controls"><label>YOUR BID (MIN. {money(game.currentBid + 100)})</label><div className="bid-input-row"><input type="number" min={game.currentBid+100} step="100" value={bidAmount} onChange={e => setBidAmount(Number(e.target.value))}/><button className="primary" onClick={placeBid} disabled={!myPlayer || bidAmount <= game.currentBid || bidAmount > myPlayer.coins}>Place bid ↗</button></div><div className="quick-bids"><button onClick={() => setBidAmount(game.currentBid+100)}>+100</button><button onClick={() => setBidAmount(game.currentBid+500)}>+500</button><button onClick={() => setBidAmount(game.currentBid+1000)}>+1,000</button></div>{isHost && <button className="secondary full finish-button" onClick={finishMovie}>Close auction & award movie</button>}</div>}
          {game.status === 'finished' && <div className="finished-message">🏆 Game over! Check the final leaderboard below.</div>}
          </div></div> : <p>Waiting for room state…</p>}
          {notice && <div className="notice in-game">{notice}</div>}
        </section>
        <aside className="side-panel">
          <div className="side-title"><h3>Players</h3><span>{game?.players.length || 0}/8</span></div>
          <div className="player-list">{(game?.players || []).map((p, i) => <div className={`player-row ${p.id === player.id ? 'you' : ''}`} key={p.id}><div className="avatar">{p.name.slice(0,1).toUpperCase()}</div><div className="player-info"><b>{p.name}{p.id === player.id ? ' (You)' : ''}</b><small>{p.id === game.hostId ? 'ROOM HOST' : p.movies.length ? `${p.movies.length} MOVIE(S)` : 'BIDDER'}</small></div><strong>{money(p.coins)}</strong></div>)}</div>
          <div className="side-title collection-title"><h3>Movie collection</h3></div>
          {(myPlayer?.movies || []).length ? <ul className="collection">{myPlayer.movies.map(m => <li key={m}>🎬 {m}</li>)}</ul> : <p className="empty-collection">Your collection is empty. Win your first movie!</p>}
          <div className="side-title history-title"><h3>Recent results</h3></div>
          {(game?.finished || []).slice(-4).reverse().map((f, i) => <div className="history-row" key={`${f.title}-${i}`}><span>🎞️</span><div><b>{f.title}</b><small>{f.winner} · {f.price ? money(f.price) : 'No bids'}</small></div></div>)}
        </aside>
      </div>
      <section className="leaderboard"><div className="side-title"><h3>🏆 Leaderboard</h3><span>Most coins remaining</span></div><div className="leader-grid">{sortedPlayers.map((p, i) => <div className="leader-card" key={p.id}><span className="rank">#{i+1}</span><div className="avatar">{p.name.slice(0,1).toUpperCase()}</div><b>{p.name}</b><strong>{money(p.coins)}</strong><small>{p.movies.length} movie(s) won</small></div>)}</div></section>
    </section>}

    <footer><span>© 2026 MovieArena · Fan-made game concept</span><span>Virtual coins only · No real-money betting</span></footer>
  </main>;
}