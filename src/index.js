/**
 * PLATO Room Directory — public catalog of PLATO rooms.
 *
 * Rooms register themselves here. Visitors can discover active rooms,
 * see their health status, and get connection details.
 *
 * Endpoints:
 *   GET  /                   — directory dashboard
 *   GET  /api/rooms          — list all registered rooms
 *   GET  /api/rooms/:name    — get a specific room
 *   POST /api/rooms/register — register or update a room
 *   POST /api/rooms/:name/health — update health status (called by room itself)
 *   DELETE /api/rooms/:name  — deregister a room
 *   GET  /health             — health check
 *
 * A "room" is a PLATO engine instance running somewhere (boat, cloud, browser).
 * Rooms heartbeat every 60s. Rooms without a heartbeat for 5 min are marked stale.
 */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    // Health
    if (url.pathname === "/health") {
      return json({ ok: true, service: "plato-room-directory", version: "0.1.0" }, cors);
    }

    // List rooms
    if (url.pathname === "/api/rooms" && request.method === "GET") {
      const rooms = await listRooms(env);
      return json({ rooms, count: rooms.length }, cors);
    }

    // Register a room
    if (url.pathname === "/api/rooms/register" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || !body.name) {
        return json({ error: "Missing 'name' field" }, cors, 400);
      }

      const room = {
        name: body.name,
        url: body.url || null,
        engine: body.engine || "plato",
        version: body.version || "unknown",
        description: body.description || "",
        location: body.location || null,
        registeredAt: Date.now(),
        lastHeartbeat: Date.now(),
        status: "online",
      };

      await env.ROOMS.put(`room:${room.name}`, JSON.stringify(room));

      // Also update the room index
      const index = JSON.parse(await env.ROOMS.get("index") || "[]");
      if (!index.includes(room.name)) {
        index.push(room.name);
        await env.ROOMS.put("index", JSON.stringify(index));
      }

      return json({ ok: true, room }, cors);
    }

    // Health heartbeat
    const healthMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/health$/);
    if (healthMatch && request.method === "POST") {
      const roomName = healthMatch[1];
      const raw = await env.ROOMS.get(`room:${roomName}`);
      if (!raw) {
        return json({ error: "Room not found" }, cors, 404);
      }
      const room = JSON.parse(raw);
      room.lastHeartbeat = Date.now();
      room.status = "online";
      const body = await request.json().catch(() => ({}));
      if (body.engine) room.engine = body.engine;
      if (body.version) room.version = body.version;
      await env.ROOMS.put(`room:${roomName}`, JSON.stringify(room));
      return json({ ok: true, lastHeartbeat: room.lastHeartbeat }, cors);
    }

    // Get specific room
    const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (roomMatch && request.method === "GET") {
      const roomName = roomMatch[1];
      const raw = await env.ROOMS.get(`room:${roomName}`);
      if (!raw) {
        return json({ error: "Room not found" }, cors, 404);
      }
      const room = JSON.parse(raw);
      // Check staleness
      const age = Date.now() - room.lastHeartbeat;
      if (age > 5 * 60 * 1000) {
        room.status = "stale";
      }
      return json({ room }, cors);
    }

    // Deregister
    if (roomMatch && request.method === "DELETE") {
      const roomName = roomMatch[1];
      await env.ROOMS.delete(`room:${roomName}`);
      const index = JSON.parse(await env.ROOMS.get("index") || "[]");
      const newIndex = index.filter(n => n !== roomName);
      await env.ROOMS.put("index", JSON.stringify(newIndex));
      return json({ ok: true }, cors);
    }

    // Dashboard
    if (url.pathname === "/") {
      return new Response(DASHBOARD_HTML, {
        headers: { "Content-Type": "text/html; charset=utf-8", ...cors },
      });
    }

    return json({ error: "Not found" }, cors, 404);
  },
};

async function listRooms(env) {
  const index = JSON.parse(await env.ROOMS.get("index") || "[]");
  const rooms = [];
  for (const name of index) {
    const raw = await env.ROOMS.get(`room:${name}`);
    if (raw) {
      const room = JSON.parse(raw);
      const age = Date.now() - room.lastHeartbeat;
      room.status = age > 5 * 60 * 1000 ? "stale" : "online";
      room.ageSeconds = Math.floor(age / 1000);
      rooms.push(room);
    }
  }
  return rooms.sort((a, b) => b.lastHeartbeat - a.lastHeartbeat);
}

function json(data, extraHeaders = {}, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>PLATO Room Directory</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { background: #0a0a0f; color: #c0c0d0; font-family: 'SF Mono', monospace; padding: 2rem; max-width: 900px; margin: 0 auto; }
    h1 { color: #e0e0f0; margin-bottom: 0.5rem; }
    .subtitle { color: #707080; margin-bottom: 2rem; }
    .room { background: #13131a; border: 1px solid #2a2a35; border-radius: 8px; padding: 1rem 1.5rem; margin-bottom: 0.75rem; display: flex; justify-content: space-between; align-items: center; }
    .room-name { color: #e0e0f0; font-weight: bold; }
    .room-engine { color: #79c0ff; font-size: 0.875rem; }
    .room-meta { color: #707080; font-size: 0.75rem; margin-top: 0.25rem; }
    .status { padding: 0.25rem 0.75rem; border-radius: 12px; font-size: 0.75rem; font-weight: bold; }
    .status.online { background: #0d2818; color: #7ee787; }
    .status.stale { background: #2a1a00; color: #d29922; }
    .empty { text-align: center; color: #707080; padding: 3rem; }
    .refresh { background: #13131a; border: 1px solid #2a2a35; color: #c0c0d0; padding: 0.5rem 1rem; border-radius: 4px; cursor: pointer; }
    .refresh:hover { border-color: #505060; }
    a { color: #79c0ff; text-decoration: none; }
  </style>
</head>
<body>
  <h1>🏛️ PLATO Room Directory</h1>
  <p class="subtitle">Discover active PLATO engine rooms across the SuperInstance ecosystem</p>
  <button class="refresh" onclick="load()">↻ Refresh</button>
  <div id="rooms" style="margin-top: 1rem;"></div>
  <script>
    async function load() {
      const res = await fetch('/api/rooms');
      const data = await res.json();
      const el = document.getElementById('rooms');
      if (data.count === 0) {
        el.innerHTML = '<div class="empty">No rooms registered yet.<br>Register a room: POST /api/rooms/register</div>';
        return;
      }
      el.innerHTML = data.rooms.map(r => {
        const status = r.status === 'online' ? '<span class="status online">ONLINE</span>' : '<span class="status stale">STALE</span>';
        const url = r.url ? '<a href="' + r.url + '">' + r.url + '</a>' : '';
        return '<div class="room"><div><div class="room-name">' + r.name + ' <span class="room-engine">' + r.engine + ' v' + r.version + '</span></div><div class="room-meta">' + (r.description || '') + ' ' + url + ' · ' + r.ageSeconds + 's ago</div></div>' + status + '</div>';
      }).join('');
    }
    load();
    setInterval(load, 30000);
  </script>
</body>
</html>`;
