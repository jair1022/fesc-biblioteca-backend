const express = require('express')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const pool = require('../db')

const router = express.Router()

const emailRegex = /@fesc\.edu\.co$/i

router.post('/register', async (req, res) => {
  try {
    const { email, password, fullName } = req.body
    if (!email || !password) {
      return res.status(400).json({ message: 'Email y contraseña son obligatorios.' })
    }
    if (!emailRegex.test(email)) {
      return res.status(400).json({ message: 'Solo se permiten correos @fesc.edu.co.' })
    }

    const normalizedEmail = email.toLowerCase().trim()
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [normalizedEmail])
    if (existing.rowCount > 0) {
      return res.status(409).json({ message: 'El correo ya está registrado.' })
    }

    const passwordHash = await bcrypt.hash(password, 10)
    const result = await pool.query(
      `INSERT INTO users (email, full_name, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, email, full_name, role, active, created_at`,
      [normalizedEmail, fullName || null, passwordHash],
    )

    return res.status(201).json({ user: result.rows[0] })
  } catch (error) {
    console.error('Register error:', error)
    return res.status(500).json({ message: 'Error registrando usuario.' })
  }
})

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body
    if (!email || !password) {
      return res.status(400).json({ message: 'Email y contraseña son obligatorios.' })
    }

    const normalizedEmail = email.toLowerCase().trim()
    const result = await pool.query(
      'SELECT id, email, full_name, role, active, password_hash FROM users WHERE email = $1',
      [normalizedEmail],
    )
    if (result.rowCount === 0) {
      return res.status(401).json({ message: 'Credenciales inválidas.' })
    }

    const user = result.rows[0]
    if (!user.active) {
      return res.status(403).json({ message: 'Usuario inactivo.' })
    }

    const match = await bcrypt.compare(password, user.password_hash)
    if (!match) {
      return res.status(401).json({ message: 'Credenciales inválidas.' })
    }

    const token = jwt.sign(
      { sub: user.id, role: user.role, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '8h' },
    )

    return res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
      },
    })
  } catch (error) {
    console.error('Login error:', error)
    return res.status(500).json({ message: 'Error iniciando sesión.' })
  }
})

module.exports = router
