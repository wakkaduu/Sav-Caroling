/**
 * Vercel Serverless Counter API for "Namamasko po!"
 * Zero npm dependencies — talks directly to Upstash Redis REST API.
 *
 * Setup in Vercel Dashboard (sav-online-caroling project):
 *   Storage -> Create Database -> Upstash Redis (Free) -> Connect to Project
 *   (Automatically sets UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN)
 */

'use strict';

const KEYS = {
  pamasko: 'sav_caroling_pamasko',
  patawad: 'sav_caroling_patawad',
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

async function redisRequest(baseUrl, token, path) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Redis REST error: ${response.status}`);
  }
  return response.json();
}

async function readCounts(baseUrl, token) {
  const data = await redisRequest(
    baseUrl,
    token,
    `/mget/${KEYS.pamasko}/${KEYS.patawad}`
  );
  const values = Array.isArray(data.result) ? data.result : [0, 0];
  return {
    pamasko: Number(values[0] || 0),
    patawad: Number(values[1] || 0),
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
      configured: false,
    });
  }

  try {
    if (req.method === 'POST') {
      const type = String((req.query && req.query.type) || '').toLowerCase();
      if (type !== 'pamasko' && type !== 'patawad') {
        return res.status(400).json({ error: 'Invalid counter type' });
      }
      await redisRequest(baseUrl, token, `/incr/${KEYS[type]}`);
      const counts = await readCounts(baseUrl, token);
      return res.status(200).json(counts);
    }

    if (req.method === 'GET') {
      const counts = await readCounts(baseUrl, token);
      return res.status(200).json(counts);
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (_err) {
    return res.status(500).json({ error: 'Failed to update counter' });
  }
};
