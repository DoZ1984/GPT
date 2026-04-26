const request = require('supertest');
const fs = require('fs');
let app;

beforeAll(() => {
  if (fs.existsSync('database.db')) fs.unlinkSync('database.db');
  app = require('../server');
});

test('flujo base de Grand Text Auto', async () => {
  const agent = request.agent(app);

  await agent.post('/register').send('username=test&password=pass').expect(302);
  await agent.post('/login').send('username=test&password=pass').expect(302);

  const gamePage = await agent.get('/game').expect(200);
  expect(gamePage.text).toContain('Grand Text Auto');
  expect(gamePage.text).toContain('Mapa táctico');

  const missionResponse = await agent.post('/game/command').send('command=mission').expect(200);
  expect(missionResponse.text).toContain('Nueva misión');

  const attackResponse = await agent.post('/game/command').send('command=attack').expect(200);
  expect(attackResponse.text).toMatch(/Atacaste|ya est/);

  const buyResponse = await agent.post('/game/command').send('command=buy apartment').expect(200);
  expect(buyResponse.text).toContain('Compraste propiedad');

  const state = await agent.get('/api/state').expect(200);
  expect(state.body).toHaveProperty('zone');
  expect(state.body).toHaveProperty('inventory');
});
