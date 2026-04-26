const express = require('express');
const session = require('express-session');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bcrypt = require('bcrypt');

const app = express();
const db = new sqlite3.Database('database.db');

const ZONES = {
  Downtown: ['Barrio Sur', 'Puerto'],
  'Barrio Sur': ['Downtown', 'Viejo Mercado'],
  Puerto: ['Downtown', 'Viejo Mercado'],
  'Viejo Mercado': ['Barrio Sur', 'Puerto', 'Colinas'] ,
  Colinas: ['Viejo Mercado']
};

const NPC_TEMPLATES = {
  Downtown: [{ id: 'rata-callejera', name: 'Rata Callejera', hp: 20, damage: 4, reward: 40 }],
  'Barrio Sur': [{ id: 'pandillero', name: 'Pandillero', hp: 35, damage: 8, reward: 80 }],
  Puerto: [{ id: 'contrabandista', name: 'Contrabandista', hp: 40, damage: 10, reward: 95 }],
  'Viejo Mercado': [{ id: 'mercenario', name: 'Mercenario', hp: 55, damage: 12, reward: 130 }],
  Colinas: [{ id: 'capo', name: 'Capo Local', hp: 75, damage: 16, reward: 250 }]
};

const SHOP_ITEMS = {
  medkit: { price: 75, type: 'consumable' },
  bat: { price: 120, type: 'weapon' },
  pistol: { price: 350, type: 'weapon' },
  apartment: { price: 900, type: 'property' },
  garage: { price: 700, type: 'property' }
};

const MISSIONS = [
  { id: 'first-blood', title: 'Primera Sangre', objective: 'Elimina 1 NPC', reward: 180, check: state => state.stats.kills >= 1 },
  { id: 'collector', title: 'Cobrador', objective: 'Llega a $1200 en efectivo', reward: 260, check: state => state.cash >= 1200 },
  { id: 'landlord', title: 'Pequeño magnate', objective: 'Compra 1 propiedad', reward: 320, check: state => state.properties.length >= 1 }
];

function createInitialState() {
  return {
    zone: 'Downtown',
    hp: 100,
    maxHp: 100,
    cash: 1000,
    wanted: 0,
    inventory: { medkit: 1, bat: 1 },
    properties: [],
    activeMission: null,
    completedMissions: [],
    stats: { kills: 0 },
    npcStates: {}
  };
}

function cloneNpcTemplates() {
  const npcStates = {};
  Object.entries(NPC_TEMPLATES).forEach(([zone, npcs]) => {
    npcStates[zone] = npcs.map(npc => ({ ...npc }));
  });
  return npcStates;
}

function getPlayerFace(state) {
  const ratio = state.hp / state.maxHp;
  if (ratio > 0.65) {
    return String.raw`  .----.
 / o  o\\
|   /\  |
| \____/|
 \______/`;
  }
  if (ratio > 0.3) {
    return String.raw`  .----.
 / -  -\\
|   --  |
|  ____ |
 \______/`;
  }
  return String.raw`  .----.
 / x  x\\
|   __  |
|  /  \ |
 \______/`;
}

function getMapAscii(currentZone) {
  const marker = zone => (zone === currentZone ? '[@]' : '[ ]');
  return [
    `${marker('Colinas')} Colinas`,
    '     |',
    `${marker('Viejo Mercado')} Viejo Mercado`,
    '   /      \\',
    `${marker('Barrio Sur')} Barrio Sur   ${marker('Puerto')} Puerto`,
    '      \   /',
    `${marker('Downtown')} Downtown`
  ].join('\n');
}

function inventoryToList(inventory) {
  return Object.entries(inventory)
    .filter(([, qty]) => qty > 0)
    .map(([item, qty]) => `${item} x${qty}`);
}

function ensureNpcState(state) {
  if (!state.npcStates || Object.keys(state.npcStates).length === 0) {
    state.npcStates = cloneNpcTemplates();
  }
}

function getCurrentNpc(state, npcId) {
  const npcs = state.npcStates[state.zone] || [];
  if (npcId) {
    return npcs.find(npc => npc.id === npcId || npc.name.toLowerCase() === npcId.toLowerCase());
  }
  return npcs[0];
}

function withUser(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  return next();
}

function loadPlayerState(userId) {
  return new Promise((resolve, reject) => {
    db.get('SELECT state FROM players WHERE user_id = ?', [userId], (err, row) => {
      if (err) return reject(err);
      if (!row) {
        const state = createInitialState();
        state.npcStates = cloneNpcTemplates();
        return db.run(
          'INSERT INTO players (user_id, state) VALUES (?, ?)',
          [userId, JSON.stringify(state)],
          insertErr => {
            if (insertErr) return reject(insertErr);
            return resolve(state);
          }
        );
      }
      const parsed = JSON.parse(row.state);
      ensureNpcState(parsed);
      return resolve(parsed);
    });
  });
}

function savePlayerState(userId, state) {
  return new Promise((resolve, reject) => {
    db.run('UPDATE players SET state = ? WHERE user_id = ?', [JSON.stringify(state), userId], err => {
      if (err) return reject(err);
      return resolve();
    });
  });
}

function buildRenderData(state, message) {
  return {
    state,
    message,
    playerFace: getPlayerFace(state),
    mapAscii: getMapAscii(state.zone),
    inventoryItems: inventoryToList(state.inventory),
    missionCatalog: MISSIONS
  };
}

function executeCommand(state, rawCommand) {
  const input = (rawCommand || '').trim();
  if (!input) {
    return 'Escribe un comando. Usa "help" para ver opciones.';
  }

  const [command, ...args] = input.split(/\s+/);
  const normalized = command.toLowerCase();

  if (normalized === 'help') {
    return 'Comandos: status, map, move <zona>, attack [npc], heal, buy <item>, mission, complete, inventory.';
  }

  if (normalized === 'status') {
    return `HP ${state.hp}/${state.maxHp} | Cash $${state.cash} | Wanted ${state.wanted} | Zona ${state.zone}`;
  }

  if (normalized === 'map') {
    return `Te ubicas en ${state.zone}. Conexiones: ${ZONES[state.zone].join(', ')}`;
  }

  if (normalized === 'inventory') {
    const items = inventoryToList(state.inventory);
    if (!items.length) return 'Inventario vacío.';
    return `Inventario: ${items.join(', ')}`;
  }

  if (normalized === 'move') {
    const destination = args.join(' ').trim();
    if (!destination) return 'Indica una zona. Ejemplo: move Puerto';
    const normalizedDestination = Object.keys(ZONES).find(
      zone => zone.toLowerCase() === destination.toLowerCase()
    );
    if (!normalizedDestination) return 'Esa zona no existe.';
    if (!ZONES[state.zone].includes(normalizedDestination)) {
      return `No puedes ir directo de ${state.zone} a ${normalizedDestination}.`;
    }
    state.zone = normalizedDestination;
    return `Te moviste a ${state.zone}.`;
  }

  if (normalized === 'heal') {
    if (!state.inventory.medkit) return 'No tienes medkits.';
    state.inventory.medkit -= 1;
    state.hp = Math.min(state.maxHp, state.hp + 35);
    return `Usaste un medkit. HP actual: ${state.hp}/${state.maxHp}.`;
  }

  if (normalized === 'buy') {
    const item = (args[0] || '').toLowerCase();
    const config = SHOP_ITEMS[item];
    if (!config) {
      return `Item no disponible. Tienda: ${Object.keys(SHOP_ITEMS).join(', ')}`;
    }
    if (state.cash < config.price) return 'No tienes suficiente dinero.';
    state.cash -= config.price;
    if (config.type === 'property') {
      state.properties.push(item);
      return `Compraste propiedad: ${item}.`;
    }
    state.inventory[item] = (state.inventory[item] || 0) + 1;
    return `Compraste ${item}.`;
  }

  if (normalized === 'mission') {
    if (state.activeMission) {
      return `Misión activa: ${state.activeMission.title} (${state.activeMission.objective}).`;
    }
    const nextMission = MISSIONS.find(m => !state.completedMissions.includes(m.id));
    if (!nextMission) return 'No quedan misiones principales. ¡Dominas Grand Text Auto!';
    state.activeMission = { id: nextMission.id, title: nextMission.title, objective: nextMission.objective };
    return `Nueva misión: ${nextMission.title} - ${nextMission.objective}`;
  }

  if (normalized === 'complete') {
    if (!state.activeMission) return 'No tienes misión activa.';
    const mission = MISSIONS.find(m => m.id === state.activeMission.id);
    if (!mission) return 'Misión inválida.';
    if (!mission.check(state)) return `Aún no cumples: ${mission.objective}`;
    state.completedMissions.push(mission.id);
    state.activeMission = null;
    state.cash += mission.reward;
    state.wanted += 1;
    return `Misión completada. Recompensa $${mission.reward}. Wanted +1.`;
  }

  if (normalized === 'attack') {
    const target = args.join(' ');
    const npc = getCurrentNpc(state, target || undefined);
    if (!npc) return 'No hay NPCs hostiles aquí.';
    if (npc.hp <= 0) return `${npc.name} ya está fuera de combate.`;

    let playerDamage = 10;
    if (state.inventory.pistol) playerDamage = 28;
    else if (state.inventory.bat) playerDamage = 18;

    npc.hp -= playerDamage;
    let combatLog = `Atacaste a ${npc.name} e hiciste ${playerDamage} de daño.`;

    if (npc.hp <= 0) {
      state.cash += npc.reward;
      state.stats.kills += 1;
      state.wanted += 1;
      combatLog += ` ${npc.name} cayó. Ganaste $${npc.reward} y Wanted +1.`;
      return combatLog;
    }

    state.hp -= npc.damage;
    combatLog += ` ${npc.name} contraatacó por ${npc.damage}.`;
    if (state.hp <= 0) {
      state.hp = 25;
      state.cash = Math.max(0, state.cash - 120);
      state.wanted = Math.max(0, state.wanted - 1);
      combatLog += ' Fuiste derrotado y despertaste en Downtown, perdiste $120.';
      state.zone = 'Downtown';
    }
    return combatLog;
  }

  return 'Comando desconocido. Usa help.';
}

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS players (
    user_id INTEGER UNIQUE,
    state TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(session({ secret: 'grand-text-auto-secret', resave: false, saveUninitialized: false }));

app.get('/', (req, res) => {
  res.render('index', { user: req.session.user });
});

app.get('/register', (req, res) => {
  res.render('register', { error: null });
});

app.post('/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).render('register', { error: 'Usuario y contraseña son obligatorios.' });
  }
  const hashed = await bcrypt.hash(password, 10);
  db.run('INSERT INTO users (username, password) VALUES (?,?)', [username.trim(), hashed], err => {
    if (err) return res.status(409).render('register', { error: 'Usuario existente.' });
    return res.redirect('/login');
  });
});

app.get('/login', (req, res) => {
  res.render('login', { error: null });
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  db.get('SELECT * FROM users WHERE username = ?', [username], async (err, row) => {
    if (err || !row) return res.status(401).render('login', { error: 'Credenciales incorrectas.' });
    const match = await bcrypt.compare(password, row.password);
    if (!match) return res.status(401).render('login', { error: 'Credenciales incorrectas.' });
    req.session.user = { id: row.id, username: row.username };
    return res.redirect('/game');
  });
});

app.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

app.get('/game', withUser, async (req, res) => {
  const state = await loadPlayerState(req.session.user.id);
  res.render('game', {
    user: req.session.user,
    ...buildRenderData(state, 'Bienvenido a Grand Text Auto. Escribe "help" para empezar.')
  });
});

app.post('/game/command', withUser, async (req, res) => {
  const state = await loadPlayerState(req.session.user.id);
  const message = executeCommand(state, req.body.command);
  await savePlayerState(req.session.user.id, state);
  res.render('game', {
    user: req.session.user,
    ...buildRenderData(state, message)
  });
});

app.get('/api/state', withUser, async (req, res) => {
  const state = await loadPlayerState(req.session.user.id);
  res.json(state);
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`Grand Text Auto running on port ${PORT}`);
  });
}

module.exports = app;
