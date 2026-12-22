/**
 * Vercel Serverless Counter & Visitor Log API for "Namamasko po!"
 * Zero npm dependencies — talks directly to Upstash Redis REST API.
 *
 * Setup in Vercel Dashboard (sav-online-caroling project):
 *   Storage -> Create Database -> Upstash Redis (Free) -> Connect to Project
 */

'use strict';

const KEYS = {
  pamasko: 'sav_caroling_pamasko',
  patawad: 'sav_caroling_patawad',
  open: 'sav_caroling_lalamove_opens',
  log: 'sav_caroling_log',
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

async function redisCommand(baseUrl, token, commandArray) {
  const response = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commandArray),
  });

  if (!response.ok) {
    throw new Error(`Redis REST error: ${response.status}`);
  }
  return response.json();
}

async function readStats(baseUrl, token) {
  const [countsRes, logRes] = await Promise.all([
    redisCommand(baseUrl, token, ['MGET', KEYS.pamasko, KEYS.patawad, KEYS.open]),
    redisCommand(baseUrl, token, ['LRANGE', KEYS.log, '0', '49']),
  ]);

  const values = Array.isArray(countsRes.result) ? countsRes.result : [0, 0, 0];
  const rawLogs = Array.isArray(logRes.result) ? logRes.result : [];
  const logs = rawLogs
    .map((entry) => {
      try {
        return JSON.parse(entry);
      } catch (_err) {
        return null;
      }
    })
    .filter(Boolean);

  return {
    pamasko: Number(values[0] || 0),
    patawad: Number(values[1] || 0),
    lalamoveOpens: Number(values[2] || 0),
    logs,
    configured: true,
  };
}

module.exports = async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const baseUrl = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ''
  ).replace(/\/$/, '');
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    '';

  if (!baseUrl || !token) {
    return res.status(200).json({
      pamasko: 0,
      patawad: 0,
      logs: [],
      configured: false,
    });
  }

  try {
    if (req.method === 'POST') {
      let body = {};
      if (typeof req.body === 'string') {
        try {
          body = JSON.parse(req.body);
        } catch (_err) {
          body = {};
        }
      } else if (req.body && typeof req.body === 'object') {
        body = req.body;
      }

      const type = String(
        body.type || (req.query && req.query.type) || ''
      ).toLowerCase();
      if (type !== 'pamasko' && type !== 'patawad' && type !== 'open') {
        return res.status(400).json({ error: 'Invalid counter type' });
      }

      const rawName = String(
        body.name || (req.query && req.query.name) || ''
      ).trim();
      const cleanName = rawName.slice(0, 36) || 'Anonymous';

      const entry = JSON.stringify({
        name: cleanName,
        choice: type,
        at: new Date().toISOString(),
      });

      await Promise.all([
        redisCommand(baseUrl, token, ['INCR', KEYS[type]]),
        redisCommand(baseUrl, token, ['LPUSH', KEYS.log, entry]),
        redisCommand(baseUrl, token, ['LTRIM', KEYS.log, '0', '49']),
      ]);

      const stats = await readStats(baseUrl, token);
      return res.status(200).json(stats);
    }

    if (req.method === 'GET') {
      const stats = await readStats(baseUrl, token);
      return res.status(200).json(stats);
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (_err) {
    return res.status(500).json({ error: 'Failed to update stats' });
  }
};
