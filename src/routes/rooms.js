const express = require('express')
const pool = require('../db')

const router = express.Router()

const buildStatusResponse = (rows) => {
  const base = {
    sala1: { disabled: false, reservedBy: null },
    sala2: { disabled: false, reservedBy: null },
  }
  rows.forEach((row) => {
    if (!row.key) return
    base[row.key] = {
      disabled: row.disabled ?? false,
      reservedBy: row.reserved_by || null,
    }
  })
  return base
}

router.get('/status', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.key, rs.disabled, rs.reserved_by
       FROM rooms r
       LEFT JOIN room_status rs ON rs.room_id = r.id
       ORDER BY r.key`,
    )
    return res.json({ rooms: buildStatusResponse(result.rows) })
  } catch (error) {
    console.error('Room status fetch error:', error)
    return res.status(500).json({ message: 'Error consultando estado de salas.' })
  }
})

router.put('/:key/status', async (req, res) => {
  try {
    const { key } = req.params
    const { disabled, reservedBy } = req.body

    if (typeof disabled !== 'boolean') {
      return res.status(400).json({ message: 'El estado disabled es obligatorio.' })
    }

    const name = typeof reservedBy === 'string' ? reservedBy.trim() : ''
    const reservedValue = disabled ? name || null : null

    const result = await pool.query(
      `WITH target AS (
         SELECT id, key FROM rooms WHERE key = $1
       ), upsert AS (
         INSERT INTO room_status (room_id, disabled, reserved_by, updated_at)
         SELECT id, $2, $3, now() FROM target
         ON CONFLICT (room_id) DO UPDATE
         SET disabled = EXCLUDED.disabled,
             reserved_by = EXCLUDED.reserved_by,
             updated_at = EXCLUDED.updated_at
         RETURNING room_id
       )
       SELECT r.key, rs.disabled, rs.reserved_by
       FROM rooms r
       LEFT JOIN room_status rs ON rs.room_id = r.id
       WHERE r.key = $1`,
      [key, disabled, reservedValue],
    )

    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Sala no encontrada.' })
    }

    const row = result.rows[0]
    return res.json({
      room: {
        key: row.key,
        disabled: row.disabled ?? false,
        reservedBy: row.reserved_by || null,
      },
    })
  } catch (error) {
    console.error('Room status update error:', error)
    return res.status(500).json({ message: 'Error actualizando estado de sala.' })
  }
})

module.exports = router
