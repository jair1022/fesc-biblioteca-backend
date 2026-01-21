require('dotenv').config()

const express = require('express')
const cors = require('cors')
const authRoutes = require('./routes/auth')
const roomRoutes = require('./routes/rooms')
const layoutRoutes = require('./routes/layout')
const reservationRoutes = require('./routes/reservations')

const app = express()

app.use(
  cors({
    origin: process.env.CORS_ORIGIN || '*',
  }),
)
app.use(express.json())

app.get('/health', (req, res) => {
  res.json({ status: 'ok' })
})

app.use('/auth', authRoutes)
app.use('/rooms', roomRoutes)
app.use('/layout', layoutRoutes)
app.use('/reservations', reservationRoutes)

app.use((req, res) => {
  res.status(404).json({ message: 'Ruta no encontrada.' })
})

const port = Number(process.env.PORT || 4000)
app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`API listening on port ${port}`)
})
