# Grand Text Auto

Juego web tipo **MUD** en español, ambientado en una ciudad criminal en modo texto.

## Características

- Registro e inicio de sesión.
- Mapa textual con zonas conectadas.
- Rostro ASCII del jugador según su salud.
- Combate contra NPCs con sistema de daño y recompensa.
- Inventario con armas y consumibles.
- Compra de propiedades (`apartment`, `garage`).
- Misiones principales con recompensas y progreso persistente.

## Comandos dentro del juego

- `help`
- `status`
- `map`
- `move <zona>`
- `attack [npc]`
- `heal`
- `buy <item>`
- `mission`
- `complete`
- `inventory`

## Ejecutar

```bash
npm install
npm start
```

Abrir `http://localhost:3000`.

Desarrollo (auto-reload):

```bash
npm run dev
```

## Pruebas

```bash
npm test
```
