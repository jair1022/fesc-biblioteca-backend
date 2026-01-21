const express = require('express')
const jwt = require('jsonwebtoken')
const pool = require('../db')

const router = express.Router()

const authenticate = (req, res, next) => {
  const authHeader = req.headers.authorization || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
  if (!token) {
    return res.status(401).json({ message: 'No autorizado.' })
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET)
    req.user = {
      id: payload.sub,
      role: payload.role,
      email: payload.email,
    }
    return next()
  } catch {
    return res.status(401).json({ message: 'Token inválido.' })
  }
}

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Acceso restringido.' })
  }
  return next()
}

const generateCode = () => Math.random().toString(36).slice(2, 8).toUpperCase()

router.get('/occupied', authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.status, r.seat_row, r.seat_col, rooms.key AS room_key
       FROM reservations r
       JOIN rooms ON rooms.id = r.room_id
       WHERE r.status IN ('pending', 'active')`,
    )
    return res.json({ seats: result.rows })
  } catch (error) {
    console.error('Occupied seats error:', error)
    return res.status(500).json({ message: 'Error consultando disponibilidad.' })
  }
})

router.post('/:id/cancel', authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE reservations
       SET status = 'cancelled'
       WHERE id = $1 AND user_id = $2 AND status = 'pending'
       RETURNING id`,
      [req.params.id, req.user.id],
    )

    if (result.rowCount === 0) {
      return res.status(400).json({ message: 'La reserva no está pendiente o no existe.' })
    }

    return res.json({ message: 'Reserva cancelada.' })
  } catch (error) {
    console.error('Cancel reservation error:', error)
    return res.status(500).json({ message: 'Error cancelando reserva.' })
  }
})

router.get('/mine', authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.status, r.code, r.seat_row, r.seat_col, r.start_at, r.end_at, r.created_at,
              rooms.key AS room_key, rooms.name AS room_name
       FROM reservations r
       JOIN rooms ON rooms.id = r.room_id
       WHERE r.user_id = $1
       ORDER BY r.created_at DESC`,
      [req.user.id],
    )

    return res.json({
      reservations: result.rows.map((row) => ({
        id: row.id,
        status: row.status,
        code: row.code,
        seatRow: row.seat_row,
        seatCol: row.seat_col,
        startAt: row.start_at,
        endAt: row.end_at,
        createdAt: row.created_at,
        roomKey: row.room_key,
        roomName: row.room_name,
      })),
    })
  } catch (error) {
    console.error('User reservations error:', error)
    return res.status(500).json({ message: 'Error cargando tus reservas.' })
  }
})

router.post('/', authenticate, async (req, res) => {
  const { roomKey, seatRow, seatCol } = req.body || {}

  if (!roomKey || typeof seatRow !== 'number' || typeof seatCol !== 'number') {
    return res.status(400).json({ message: 'Datos de reserva inválidos.' })
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const roomResult = await client.query('SELECT id, key, name FROM rooms WHERE key = $1', [roomKey])
    if (roomResult.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ message: 'Sala no encontrada.' })
    }

    const existingReservation = await client.query(
      `SELECT id
       FROM reservations
       WHERE user_id = $1 AND status IN ('pending', 'active')
       LIMIT 1`,
      [req.user.id],
    )
    if (existingReservation.rowCount > 0) {
      await client.query('ROLLBACK')
      return res
        .status(409)
        .json({ message: 'Ya tienes una reserva activa. Finalízala antes de reservar otro PC.' })
    }

    const room = roomResult.rows[0]
    const code = generateCode()

    const insertResult = await client.query(
      `INSERT INTO reservations (user_id, room_id, seat_row, seat_col, start_at, end_at, status, code)
       VALUES ($1, $2, $3, $4, now(), now() + interval '1 hour', 'pending', $5)
       RETURNING id, created_at`,
      [req.user.id, room.id, seatRow, seatCol, code],
    )

    const reservationId = insertResult.rows[0].id
    const reservationResult = await client.query(
      `SELECT r.id, r.code, r.status, r.created_at, r.seat_row, r.seat_col,
              rooms.key AS room_key, rooms.name AS room_name,
              u.full_name, u.email
       FROM reservations r
       JOIN rooms ON rooms.id = r.room_id
       JOIN users u ON u.id = r.user_id
       WHERE r.id = $1`,
      [reservationId],
    )

    await client.query('COMMIT')

    return res.status(201).json({
      reservation: {
        id: reservationResult.rows[0].id,
        code: reservationResult.rows[0].code,
        status: reservationResult.rows[0].status,
        reservedAt: reservationResult.rows[0].created_at,
        roomKey: reservationResult.rows[0].room_key,
        roomName: reservationResult.rows[0].room_name,
        seatRow: reservationResult.rows[0].seat_row,
        seatCol: reservationResult.rows[0].seat_col,
        userName: reservationResult.rows[0].full_name,
        userEmail: reservationResult.rows[0].email,
      },
    })
  } catch (error) {
    await client.query('ROLLBACK')
    if (error.code === '23505') {
      return res.status(409).json({ message: 'El computador ya está reservado.' })
    }
    console.error('Create reservation error:', error)
    return res.status(500).json({ message: 'Error creando reserva.' })
  } finally {
    client.release()
  }
})

router.get('/requests', authenticate, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.status, r.code, r.seat_row, r.seat_col, r.created_at,
              rooms.key AS room_key, rooms.name AS room_name,
              u.full_name, u.email
       FROM reservations r
       JOIN rooms ON rooms.id = r.room_id
       JOIN users u ON u.id = r.user_id
       WHERE r.status IN ('pending', 'active')
       ORDER BY r.created_at DESC`,
    )

    return res.json({
      requests: result.rows.map((row) => ({
        id: row.id,
        status: row.status,
        code: row.code,
        seatRow: row.seat_row,
        seatCol: row.seat_col,
        requestedAt: row.created_at,
        roomKey: row.room_key,
        roomName: row.room_name,
        userName: row.full_name,
        userEmail: row.email,
      })),
    })
  } catch (error) {
    console.error('Reservations requests error:', error)
    return res.status(500).json({ message: 'Error cargando solicitudes.' })
  }
})

router.post('/:id/validate', authenticate, requireAdmin, async (req, res) => {
  const { code } = req.body || {}
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ message: 'Código requerido.' })
  }

  try {
    const result = await pool.query(
      `UPDATE reservations
       SET status = 'active', validated_at = now()
       WHERE id = $1 AND status = 'pending' AND code = $2
       RETURNING id`,
      [req.params.id, code.trim().toUpperCase()],
    )

    if (result.rowCount === 0) {
      return res.status(400).json({ message: 'Código inválido o solicitud no disponible.' })
    }

    return res.json({ message: 'Reserva validada.' })
  } catch (error) {
    console.error('Validate reservation error:', error)
    return res.status(500).json({ message: 'Error validando reserva.' })
  }
})

router.post('/:id/release', authenticate, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE reservations
       SET status = 'completed', completed_at = now()
       WHERE id = $1 AND status = 'active'
       RETURNING id`,
      [req.params.id],
    )

    if (result.rowCount === 0) {
      return res.status(400).json({ message: 'Reserva no activa.' })
    }

    return res.json({ message: 'Equipo liberado.' })
  } catch (error) {
    console.error('Release reservation error:', error)
    return res.status(500).json({ message: 'Error liberando equipo.' })
  }
})

module.exports = router
